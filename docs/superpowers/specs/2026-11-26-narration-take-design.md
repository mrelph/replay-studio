# Narration, release 2: record one take — design

Second of the two narration releases Mark asked for ("Both"). Release 1 (talk on a frame, 1.10.0) is in `2026-11-26-narration-design.md`; this builds on it. Ships as 1.11.0. Mark chose "forward only" on 2026-11-26.

## Intent

A coach presses record once and reviews a play the way they normally would — play, pause, draw, step on, play — talking the whole time. The exported MP4 is that review with their voice on it. Release 1 makes them record in short pieces; a take lets them talk it through naturally.

## Goals

1. **One control starts and stops a take.** `Shift+N` (action `video.voiceTake`), or a Record take button beside the mic button. It is a toggle, not a hold. While a take runs, a clear recording indicator shows the elapsed time.
2. **Play and pause freely during a take.** A pause becomes a hold on that frame for as long as the coach stayed on it, with the voice running through it. Playing puts the voice over the moving video, with the game sound dropped as in release 1.
3. **Stepping forward while paused is allowed.** Each frame the coach stops on gets its own hold for the time they spent there.
4. **Drawing during a take works as it does today.** The drawing appears where it was drawn; its frame holds for at least the time the coach stayed there.
5. **A take is saved as a chain of pieces** cut at every pause, resume and forward step. Each piece is a voice clip of release 1's two kinds (frozen on a frame, or playing from a source time) and shows in the Voice lane, undo, the project file and MP4 export beside release 1 clips. Release 1's replay and export code is extended for pieces (see "Where pieces meet" and "What changes in release 1 code"); it is not reused untouched.
6. **One recording, shared.** The pieces of a take point into one audio recording (an offset and a length each). The audio is stored once in memory, once in the project file, and sent once to an export.
7. **Editing after the take keeps it mostly in step.** Each piece is anchored on its own, so adding a drawing or changing a freeze inside a take moves the later pieces with their pictures. The one piece the edit falls inside, if it is a playing piece, is out of step from the edit to its own end (the voice runs on over the new hold, as in release 1), and a silence as long as the added hold follows it. The next piece is in step again.
8. **A take is one undo step.** In the Voice lane its pieces are drawn as one joined group; clicking a piece selects it, Delete removes that piece, and a Delete take button removes them all.
9. **Recording a take replaces older voice in its range.** When a take ends, every older voice clip whose time overlaps the stretch between the take's first and last source position, even partly, is removed in the same undo step.
10. **Limits.** A take stops by itself at 10 minutes. An export accepts up to 40 recordings and 400 pieces per exported clip (release 1 counted 40 clips).

## Non-goals

- Seeking backwards, scrubbing, or replaying part of the video inside a take. Any of these ends the take (see below). A true "performance" export that follows rewinds is a possible release 3.
- Moving, trimming or re-timing a piece. Delete it, or record the take again.
- Pausing the recording itself (mic off, take continues).
- Everything release 1 listed as a non-goal: sound editing, input device choice, voice in GIF, voice in editable copies.

## Anti-goals

- A project with no takes changing in any way: release 1 clips record, replay, save and export exactly as in 1.10.0, and a project with no voice still exports byte-identical to 1.9.2.
- An audible click, gap or repeated syllable where two pieces of a take meet, in the app or in an export, when the timing has not been edited since the take.
- Losing a take: if the take ends for any reason, including the microphone dying, everything recorded up to that moment is kept.
- Voice audio leaving the machine.

## Approaches

- **A chain of pieces sharing one recording (chosen).** Reuses release 1's data, replay and export almost whole; later edits keep each piece on its picture; one piece can be deleted alone.
- **One long clip plus the pauses saved as freezes.** Less to build, but any later timing change inside the take pushes the voice out of step from that point on, and deleting the voice leaves orphan freezes.
- **A take that locks its stretch of video against edits.** Keeps sync, but the coach cannot fix anything after recording.
- **For the audio:** one recording with offsets (chosen) over stopping and restarting the recorder at every cut, which drops a little speech at each cut.

## Behaviour details

- **Starting.** Allowed while paused (first piece is frozen on the current frame) or while playing forward at normal speed. Refused in the cases release 1 refuses (reverse, shuttle, slow-motion recording running, export running), while a release 1 recording is running, and when the playback speed control is not at 1x. Holding `N` does nothing during a take.
- **What ends a take.** `Shift+N` or the button again; a backward seek or backward frame step; a click or drag on the timeline; a jump key; reverse or shuttle; a change of the playback speed control; the video reaching its end or looping at the out point; the 10-minute limit; the microphone ending; loading a video or project. Starting an export is refused while a take runs. A take that ends this way is saved, with a short message saying why it stopped when the coach did not stop it.
- **Slow-motion regions** play at their own speed during a take, as they will in the export. The voice stays at normal speed.
- **Existing freezes inside the take.** The player holds on them as usual and the take runs on through the hold, as a release 1 playing clip does.
- **Existing voice clips do not play during a take** (the microphone would record them). They are the ones goal 9 replaces.
- **Where pieces meet.** The audio of a take is continuous, and the export must play it continuously when nothing has been edited since. Play lengths are fixed by the video's frames, so the holds absorb every difference:
  - A piece is cut at the audio moment the *exported picture* reaches the stop, worked out from the output timeline (frames, slow regions and existing freezes on the way), not at the wall-clock moment of the key press. A playing piece's audio length therefore equals its length in the export.
  - A frozen piece's hold runs from that moment to the audio moment the coach left the frame. If they left by resuming, hold and audio are the same length. If they left by stepping forward, the export plays one frame before the next hold, so the hold is one frame shorter than the piece's audio. A frozen piece therefore carries a hold length separate from its audio length.
  - The pieces' audio ranges tile the recording exactly: no speech lost, none doubled.
  - A frame the coach passed in under 0.2 s (a held step key) gets no hold and no piece of its own; that audio stays with the piece before it, and the next real stop's hold is longer by the difference.
  - A playing piece that starts on a frame with a hold sounds after the hold, in the app and in the export. (Today the app starts it with the hold; the two must agree.)
  - Offsets are measured on the recording's own audio clock, not wall clock, and are not rounded to 10 ms.
- **Pieces and release 1's limits.** Release 1's 0.3 s minimum, 120 s maximum and the export's 0.05 s drop do not apply to a take's pieces: no piece of a take is ever dropped, on load or on export. Pausing, playing no frames, and pausing again on the same frame stays one piece. A frozen piece on a frame that already has a frozen voice clip replaces it (release 1's one-per-frame rule).
- **Freezes and drawings during a take.** Pausing while the player is already holding on an existing freeze starts a frozen piece on that frame from the moment the hold began. Drawing while paused gives the frame its usual freeze; the frame then holds for the longer of that freeze and the piece, and if the freeze is longer the extra is silence. Pressing Play during a take resumes at once: there is no preview hold.
- **Replay in the app** starts a piece at its offset within one frame. The recorder's WebM has no seek index, so the expected route is decoding the recording and playing ranges of it through Web Audio. Decoded as mono, a 10-minute take costs about 115 MB of memory while the project is open; that is accepted. The builder proves accurate offset playback first, before the rest.
- **Deleting one piece** leaves the others where they are. The recording is kept while any piece (or the undo history) still uses it.
- **Project file** becomes version 1.6: a take's audio is stored once, pieces carry the recording's id, offset and length. Files from 1.5 and earlier open unchanged. Opening a 1.6 file in 1.10.0 is not supported.
- **Export.** Each recording is one ffmpeg input however many pieces use it. The 64 MB per export limit stays. The caps on voice tracks and on duck windows (both 40 today) rise to match goal 10. Pieces are placed to the sample, not the millisecond, so seams do not click.
- **Microphone refused or missing:** release 1's message; nothing is recorded.

## What changes in release 1 code

The builder check found these, so they are requirements rather than surprises: a frozen clip's hold length separate from its audio length; the equal-time rule above in replay; the load filter and export drop thresholds; replay from an offset instead of whole-file audio elements; audio stored per recording instead of per clip; the export's track shape, caps and placement precision. Release 1 clips must behave exactly as before through all of it.

## Found while designing

Release 1 does not check the playback speed control: a clip recorded while playing at, say, 0.5x would export against normal-speed video. This release applies the 1x rule to release 1 recordings as well.

## Left to the builder

File layout, how a recording and its pieces are represented in the store and the IPC payload, the look of the Record take button, the indicator and the joined bars, toast wording, test structure, how seams are kept inaudible.

## Testing

Focused tests per task while building. Against real ffmpeg: a take with a pause and a resume exports with continuous speech across both seams and each piece on its picture; adding a freeze inside the take afterwards keeps the later pieces on their pictures. One full suite run and one in-app plus MP4 pass before release, with a generated tone as the microphone. A real microphone is tried by Mark in the installed app.
