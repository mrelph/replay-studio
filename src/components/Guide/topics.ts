import type { ShortcutAction } from '@/stores/shortcutsStore'

interface Topic {
  title: string
  intro: string
  steps: [string, string][]
  keys: ShortcutAction[]
  tip: string
}

export const topics: Topic[] = [
  {
    title: 'Your first teaching clip',
    intro: 'Turn one play into a short video. Try a breakout where a second passing option opens up.',
    steps: [
      ['Find the moment', 'Choose Open Video or drop a local game file into the editor. Play until the puck leaves the zone, then click Mark. The new clip includes time on both sides of that moment.'],
      ['Trim the play', 'Open Clips, select the thumbnail and click Fit Clip. Drag the ends of the clip bar so the viewer sees the setup and the outcome.'],
      ['Show the decision', 'Pause just before the pass. Drag a Player Ring around the skates, then drag a Passing Lane toward the receiver. Press Play to watch the drawings appear in order.'],
      ['Keep an editable copy', 'Choose File → Save Project. Keep the source video alongside the project. To share a playable version, open Clips → Export clips and check which clips will be exported.'],
    ],
    keys: ['video.playPause', 'clip.markMoment', 'timeline.fit', 'tool.ring', 'tool.pass'],
    tip: 'Keep this guide beside the editor. Click back in the editor before using a shortcut to control the game.',
  },
  {
    title: 'Workspaces and favorites',
    intro: 'Switch workspaces as you move from watching a game to preparing feedback.',
    steps: [
      ['Pick a layout', 'Use Review to mark and tag clips, Teach to draw and narrate, Produce to build reels and export, and Library to manage teams and games. Click the current workspace to reopen its default panel.'],
      ['Adjust the view', 'Drag the edge of the inspector or the top of the timeline. Each workspace remembers its own sizes and filmstrip visibility. Click an open panel button to collapse it.'],
      ['Find a tool', 'Open the command palette with Cmd+K on Mac or Ctrl+K elsewhere. Star a tool there or right-click it in the toolbar to change your favorites.'],
      ['Refine a drawing', 'Select a graphic on the picture and open Graphics → Edit to change its properties.'],
    ],
    keys: ['tool.select', 'clip.markMoment'],
    tip: 'If you assigned that key combination to another action, use the command palette button instead.',
  },
  {
    title: 'Team profiles',
    intro: 'Keep a reusable roster and visual identity for each team.',
    steps: [
      ['Start a profile', 'Choose Library → Team profiles → New team. Check the settings copied from your personal setup. Enter the name, season and opponent, choose colors and a logo, then click Apply team details.'],
      ['Prepare the bench', 'Use Roster to add player numbers and positions. Set up lines and pairs in Lines, then customize tagging buttons in Coaching.'],
      ['Brand a game', 'Open Graphics → Titles and choose the Matchup starter. Check the opponent before placing the title.'],
      ['Keep both copies', 'Save to library keeps a reusable copy on this computer. Save Project includes the current team with the game. Update the library copy when you want to reuse changes in future games.'],
    ],
    keys: [],
    tip: 'When opening an older game, check its season before updating your library copy.',
  },
  {
    title: 'Smart collections and clip review',
    intro: 'Build a collection that updates as you tag more plays.',
    steps: [
      ['Narrow the list', 'In Clips, search names, players or notes. Pick a player and a play tag. Match All requires both tags. Match Any includes clips with either tag.'],
      ['Save a collection', 'Save the filters as a smart collection. Reopen it after tagging more clips to see the new matches. Switch between grid and list to check the results.'],
      ['Review plays', 'Focus the clip list. Use Up and Down to move, Enter to play and Escape to stop review. Turn on continuous playback to watch the sequence.'],
      ['Edit together', 'Select several clips to add or remove tags, append a note or change color. Use the Reel builder or Export clips to work with the filtered set.'],
    ],
    keys: ['clip.markMoment'],
    tip: 'Use Positive, Improvement and Teaching to distinguish what to repeat from what to work on.',
  },
  {
    title: 'Player Feedback Studio',
    intro: 'Turn roster tags into a separate teaching reel for each player.',
    steps: [
      ['Check the plays', 'Tag clips with roster players. Open Produce → Player feedback. The studio uses all tagged clips in the project, even those hidden by filters.'],
      ['Personalize each package', 'Select a player, review the intro, reorder or exclude plays, and add objectives and comments. A shared play has one classification across players.'],
      ['Choose what to share', 'Existing timeline narration is audible to every recipient of that segment when included. Choose the optional PDF for player comments, objectives and stills from the rendered video.'],
      ['Export and verify', 'Select recipients and an output folder. Each new batch gets a separate folder. After cancelling, use Retry unfinished with the same settings to keep completed files. Check each package before sending it.'],
    ],
    keys: [],
    tip: 'The editable project contains feedback for all players. Share only the intended player’s MP4 and PDF.',
  },
  {
    title: 'Playback and workspace',
    intro: 'Use the upper slider for the whole game and the lower timeline for detailed edits.',
    steps: [
      ['Make playback smoother', 'Choose Create proxy above the picture. Keep editing while a smaller video is prepared, then choose Use proxy. Switch back with Use original. The temporary copy lasts until you close the video. Exports always use the original.'],
      ['Find a sound', 'The timeline draws an audio waveform in the background as source analysis completes. Zoom in to line up a whistle or a puck impact with a cut. Silent sources have no waveform.'],
      ['Scan the game', 'Use the backward and forward shuttle keys to search in either direction. Tap again to go faster. Stop the shuttle, then use the frame buttons beside Play to find the exact release.'],
      ['Read the clock', 'The three groups show minutes, seconds and frames. At 30 frames per second, 00:05:15 is five and a half seconds into the source.'],
      ['Organize the view', 'Switch between Clips, Layers, Graphics and Camera at the top. Click the active panel again to close it. The theme picker changes the workspace colors.'],
      ['Give the video more room', 'Focus hides the sidebar and editing timeline. Playback and drawing stay available. Use Exit focus to get the editing controls back.'],
    ],
    keys: ['video.shuttleReverse', 'video.pause', 'video.shuttleForward', 'video.stepBackward', 'video.stepForward', 'video.toggleMute'],
    tip: 'Choose Help → Keyboard Shortcuts in the editor to see all bindings or change them with Edit shortcuts.',
  },
  {
    title: 'Broadcast graphics',
    intro: 'Use Graphics to give a series of clips the same team colors, titles and motion.',
    steps: [
      ['Set the look', 'In Graphics → Look, choose Broadcast for glow, Coaching for contrast or Minimal for clean lines. Set both colors, enter a team name and add a PNG, JPEG or WebP logo. Save kit keeps a reusable copy on this computer.'],
      ['Apply the look', 'Choose whether to keep drawing colors, recolor the project or style only new graphics. Click Apply look. Undo restores the previous look. Placed logos keep their image until you select one and choose Replace logo in Titles.'],
      ['Identify a player', 'Choose Titles → Player nameplate. Pick a roster entry or type a name and jersey number, add a position and click Add at playhead. Drag the plate into place. Select it again to edit the text.'],
      ['Introduce the play', 'Use New graphic to add a lower third, teaching caption or logo. Save as template keeps your wording on this computer. Trim each graphic on the timeline.'],
      ['Compare routes', 'Drag a passing corridor from passer to receiver or a defensive triangle from the middle of its base to its tip. With Route comparison, trace the actual route first, then drag the recommended route. The dashed line marks the recommendation. Esc cancels the pair.'],
      ['Direct attention', 'In Motion, select a ring or spotlight to pulse it. Adjust the spotlight glow and background dimming. Select drawings starting on the same frame and use Stagger reveal to show them in order. This can add or extend a freeze.'],
    ],
    keys: ['tool.passingCorridor', 'tool.defensiveTriangle', 'tool.routeComparison', 'edit.staggerReveal'],
    tip: 'Enable Burn in drawings when exporting clips. The editable copy pairs a clean video with a project containing your graphics.',
  },
  {
    title: 'Timeline and Follow',
    intro: 'Follow keeps the playhead visible when you zoom into part of a game. It starts on. It only moves the timeline view.',
    steps: [
      ['Zoom into the play', 'Select a clip and choose Fit Clip, or use the zoom controls around the playhead. Drag across the ruler to scrub. The filmstrip button shows clickable video frames.'],
      ['Watch the edge', 'With Follow on, the view stays still until the playhead leaves the visible range. Then the timeline shifts to show more of what comes next. This works in reverse too.'],
      ['Inspect another moment', 'Pan with the lower slider, horizontal scrolling or Shift + mouse wheel. This turns Follow off. Fit Clip also turns it off if the fitted clip excludes the playhead.'],
      ['Find your place again', 'Click Follow to bring the playhead back into view at the same zoom. Full Video restores the whole game.'],
    ],
    keys: ['timeline.in', 'timeline.out', 'timeline.fit', 'timeline.reset'],
    tip: 'If the entire game is visible, toggling Follow has no visible effect. Use Camera to zoom the picture itself.',
  },
  {
    title: 'Mark and trim clips',
    intro: 'Use Mark while watching live playback, or set exact In and Out points for a specific range.',
    steps: [
      ['Capture a moment', 'Click Mark without pausing. By default a clip starts eight seconds before the playhead and ends four seconds after it. Adjust the pre-roll and post-roll in Clips settings.'],
      ['Choose precise boundaries', 'Set In at the beginning and Out at the end. Click Add clip in Clips. Setting the points alone does not create a library clip.'],
      ['Refine the cut', 'Select the clip thumbnail, use Fit Clip and drag either edge of the clip bar. The nudge keys move the selected clip boundary by one frame. With no clip selected they adjust the In or Out point.'],
      ['Review the result', 'Check the source and output lengths on the timeline. Holds and slow motion can make the finished clip longer than the selected source range.'],
    ],
    keys: ['clip.markMoment', 'inout.setIn', 'inout.setOut', 'clip.add', 'trim.inBackward', 'trim.inForward', 'trim.outBackward', 'trim.outForward'],
    tip: 'Give yourself a second of setup before the decision. A clip that starts on the pass can hide why the player chose it.',
  },
  {
    title: 'Roster, tags and favorites',
    intro: 'Collect every shift or decision for one player without cutting separate video files.',
    steps: [
      ['Add your roster', 'Open Clips → Coaching → Manage buttons and roster. Import CSV, TSV or text, or paste rows with Number and Name columns. Check the imported players before marking plays.'],
      ['Set up coaching buttons', 'Adjust the label, color, shortcut and time before and after each event. Keep Clips open when using coaching shortcuts.'],
      ['Tag the play', 'Select players under Coaching, then click Goal, Shot, Zone entry or Turnover. To tag an existing clip, open it and use Associate roster players. Use the star to mark a favorite.'],
      ['Review a player', 'Open Filter by tag or player, select the player and review the matching clips. Open Reel builder to start a new sequence with that selection.'],
    ],
    keys: ['clip.markMoment', 'clip.add'],
    tip: 'Mark uses the general time window and sticky tags. Use a coaching button to include its event name and selected players.',
  },
  {
    title: 'Draw on the video',
    intro: 'Choose a tool on the left rail. The color swatch at the top opens Drawing settings.',
    steps: [
      ['Choose a look', 'Pick a graphics preset or set Team colors. Choose line width and style. Duration controls how long a drawing stays visible. Freeze only keeps it on the held frame.'],
      ['Mark a player', 'Drag a Player Ring at the skates. With Player Number, enter the jersey number in the tool settings and click to place it. Numbers are entered manually.'],
      ['Trace a route', 'Drag an Arrow from start to finish or use Passing Lane for a dashed pass. For a Zone, click at least three corners and press Enter to finish. Escape cancels an unfinished zone.'],
      ['Explain and refine', 'Use Spotlight to dim the surroundings or Magnifier for a close look. Add a Callout for a short label. Double-click the callout to edit it. Use Select to move or resize a drawing.'],
    ],
    keys: ['tool.select', 'tool.pen', 'tool.arrow', 'tool.pass', 'tool.badge', 'tool.ring', 'tool.zone', 'tool.callout', 'edit.undo'],
    tip: 'A ring stays where you draw it. Use Freeze only when the player will skate away from the mark.',
  },
  {
    title: 'Freezes and slow motion',
    intro: 'Hold one frame for an explanation, or stretch a moving play so the viewer can see the details.',
    steps: [
      ['Time a freeze', 'Press Freeze once to stop the frame. Press it again or resume playback to keep the elapsed pause. A tap under 0.3 seconds is ignored. Scrubbing away cancels timing.'],
      ['Use an automatic hold', 'Drawing on a frame adds a hold sized for the drawings. Play previews it. Press Play again to skip the rest of the preview. Edit the freeze marker on the timeline to change its length.'],
      ['Slow a stretch of video', 'While playing, hold the Slow control and release at the end of the play. This records a half-speed region. Review it in the speed lane before exporting.'],
    ],
    keys: ['video.freeze', 'video.slow', 'video.playPause'],
    tip: 'A ten-second clip with a three-second freeze lasts thirteen seconds if the rest plays at normal speed.',
  },
  {
    title: 'Teaching sequences',
    intro: 'Reveal one idea at a time during a single freeze. For example, identify the puck carrier, wait, then show the open lane.',
    steps: [
      ['Build one frame', 'Pause and add two or more drawings without moving the playhead. Select a drawing or return to the drawn frame to enable Sequence on the timeline.'],
      ['Order the explanation', 'Click Sequence. Use the row arrows to move a drawing earlier or later. Set how long each drawing takes to appear and enter a Pause after it. Press Enter to apply a time.'],
      ['Fit and check the hold', 'Choose Add Hold or Fit Hold if offered. Preview sequence plays the reveals in order. If the end is cut short, lengthen the hold or shorten the pauses.'],
    ],
    keys: ['video.stepBackward', 'video.stepForward', 'tool.badge', 'tool.pass'],
    tip: 'Leave a pause after the first drawing so players can call out the next option before you reveal it.',
  },
  {
    title: 'Camera zoom and pan',
    intro: 'Frame a detail in the video and move back out to show the result. The video and its drawings move together.',
    steps: [
      ['Start wide', 'Open Camera and seek to the start of the move. Click Set wide to establish the full frame.'],
      ['Frame the decision', 'Advance to the key moment. Drag on the small picture and adjust Zoom. Inspect the main video for cropped drawings. Reset cancels a pending adjustment.'],
      ['Commit the shot', 'Choose Smooth for a gradual move, Linear for a steady move or Cut for an instant change. Click Set shot or Update shot before moving to another frame.'],
      ['Pull back', 'Advance again and click Set wide. Use Preview to review the move. Click a shot in the list to revisit it or use its trash button to delete it.'],
    ],
    keys: ['video.stepForward', 'video.stepBackward', 'edit.undo'],
    tip: 'The last shot stays in effect through the rest of the video, including later clips. Add a wide shot where the close-up should end.',
  },
  {
    title: 'Narration and takes',
    intro: 'Use a short voice clip for a single point. Record a take to talk through a play while controlling it.',
    steps: [
      ['Test the microphone', 'Click Narration settings beside the recording controls. Choose a microphone, check Noise reduction and Voice leveling, then select Test microphone. Speak for up to five seconds, watch the meter and listen back. The test stays out of your project.'],
      ['Mix the sound', 'Adjust Game audio and Narration in Narration studio. These levels apply to preview and MP4 export and travel with your project. Game sound under voice lowers the game automatically. Choose Low for 25%, Muted for silence or Full for no change.'],
      ['Prepare the audio', 'Set playback to 1× and allow microphone access. Choose Game sound under voice on the timeline to adjust the game audio beneath your voice.'],
      ['Record a short comment', 'Hold the voice shortcut while talking and release to stop. Paused video holds the frame for the comment. Playing video continues under your voice. Clips under 0.3 seconds are ignored.'],
      ['Talk through a play', 'Press Record a take once to start. Play, pause, step forward and draw as you talk. Press again to stop. Jumping, going backward or changing speed ends the take.'],
      ['Edit the narration', 'Select a Voice lane piece. Enter Start and End in seconds from the beginning of that piece. Trim to range keeps the selected audio. Split at start makes two pieces. On a frozen frame use the piece selector to switch between them.'],
      ['Replace a phrase', 'Choose a range of at least 0.3 seconds. Click Re-record range and speak immediately. Recording stops automatically. Cancel recording leaves the old audio in place. Use Undo to reverse a completed edit.'],
      ['Review and correct', 'Click a piece on the Voice lane to hear it. Delete removes the selected piece. Delete take removes the entire take. A new take replaces older voice in its range and Undo can restore it.'],
    ],
    keys: ['video.voice', 'video.voiceTake', 'video.playPause', 'edit.undo'],
    tip: 'Finish recording before saving or exporting. Use MP4 for narration. GIF has no audio.',
  },
  {
    title: 'Build a highlight reel',
    intro: 'Save several ordered playlists from the same game, each with its own selection and title timing.',
    steps: [
      ['Choose the clips', 'Open Clips, filter by player or tag if needed, then click Reel builder. Drag thumbnails or use the arrows to reorder. Removing a clip from the sequence leaves it in the library.'],
      ['Name the reel', 'Enter a name and choose whether to show a title card before each clip. Set the card duration. Save reel stores the sequence in this project. Save the project to keep it on disk.'],
      ['Watch before exporting', 'Click Prepare preview and wait for rendering. Play or scrub the preview, or click a thumbnail to jump to its chapter. After changing the sequence, refresh the preview.'],
      ['Make another version', 'Choose New reel under Project reels to start another selection. Save or discard pending reel edits before switching. Choose a saved name to reopen it.'],
      ['Deliver the reel', 'Check the folder and quality, then click Export MP4. Enable Also save individual clips if you need the separate plays too.'],
    ],
    keys: [],
    tip: 'The preview is temporary. Export MP4 creates the file you can share.',
  },
  {
    title: 'Save and recover projects',
    intro: 'A project keeps the edit instructions and recorded narration. It still needs the original video.',
    steps: [
      ['Save your work', 'Choose File → Save Project and select a location for the .rsproj file. The amber dot beside Save indicates unsaved changes. Use File → Load Project to resume an edit.'],
      ['Return to an edit', 'Choose a project thumbnail on the start screen. Removing an entry from the list leaves your files on disk.'],
      ['Move a project', 'Choose File → Collect Project and Video. Pick a destination with room for the entire recording. Move the new folder as a unit. Your current project remains open and any unsaved edits still need saving.'],
      ['Relink a video', 'When the original is missing, Replay Studio tries the same filename next to the project. If prompted, choose the matching recording and save the project to keep the new path.'],
      ['Open an earlier save', 'Choose File → Open Previous Version and pick the current project. Replay Studio keeps one previous save on this computer for each project path. The earlier edit opens as an unsaved copy.'],
      ['Understand the draft', 'After changes, Replay Studio writes a separate local recovery draft. Closing or switching videos with unsaved edits offers Save, Discard or Cancel. Discard removes the draft.'],
      ['Recover after an interruption', 'At the next launch choose Recover project to reopen the last completed draft. If the video is offline, choose Save a copy and reconnect the original drive before opening the copy.'],
      ['Keep the recovered edit', 'Check the timeline and voice clips, then use Save Project. Choose a new filename to keep the earlier project too.'],
    ],
    keys: [],
    tip: 'Save edits in Reel builder and finish any recording before leaving. The recovery draft only includes changes already applied to the project.',
  },
  {
    title: 'Export and troubleshoot',
    intro: 'Choose an output based on what the viewer needs to receive.',
    steps: [
      ['One video or range', 'Use Export at the top of the editor. Set both In and Out and enable the In/Out range option for a shorter selection. Check that annotations are included if you want the drawings.'],
      ['Several separate files', 'Open Clips → Export clips. Review the selected clips, quality and destination. For one continuous video, use Reel builder instead.'],
      ['Find the output', 'Check the displayed folder in the clip or reel dialog. File → Export Folder changes the destination. Reset Export Folder to Downloads returns it to Downloads.'],
      ['If something is missing', 'For silent narration, check that a voice clip overlaps the range and choose MP4. For missing drawings, check their timing and the Camera crop. For a longer export, check holds, slow motion and title cards.'],
      ['If rendering stops', 'Finish any active recording, check available disk space and choose a writable folder. Try a short In/Out range to isolate the problem.'],
    ],
    keys: ['inout.setIn', 'inout.setOut'],
    tip: 'To keep making changes later, save the project as well as the finished video.',
  },
]

export function findTopics(query: string) {
  const terms = query.trim().toLowerCase().split(/\s+/)
  return topics.filter(topic => {
    const text = [topic.title, topic.intro, ...topic.steps.flat(), topic.tip].join(' ').toLowerCase()
    return terms.every(term => text.includes(term))
  })
}
