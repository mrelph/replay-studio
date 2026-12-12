# Replay Studio Quick Start Guide

Open **Help → User Guide** or press **F1** to read the offline guide beside your project. Choose **Watch tutorial** for a captioned walkthrough. Use Ctrl+F or Command+F to search the guide and Enter to open the first result.

## Build a teaching clip

1. In **Clips → Coaching → Manage buttons and roster**, paste a roster with Number and Name columns. Select a player under Coaching, then mark a Shot. Each button includes time before and after the play. Adjust those times in the same settings.
2. In **Camera**, choose **Set wide** before the play. Advance to the decision, drag on the small preview and choose **Set shot**. Set another wide shot later to pull back. The final framing holds until another shot.
3. Pause at the decision. Choose a graphics preset in Drawing settings, mark the player with **Player Number** and drag a **Passing Lane** to the intended receiver. Badge numbers are entered manually.
4. Open **Sequence** on that frame. Move the number before the pass, enter a pause and press Enter. Use **Add Hold** or **Fit Hold** if offered, then **Preview sequence**.
5. Star the clip, filter by player in **Clips** and check the selection before **Reel builder**. Save the project to keep the camera and sequence editable.

## Save and recover your work

The amber dot on Save means the project has unsaved changes. Replay Studio writes a separate local recovery draft shortly after you edit. Use **Save Project** to choose a permanent project file. Keep the original video available.

After an interruption, choose **Recover project** to reopen the last completed draft, or **Save a copy** if the video is offline. **Discard draft** removes the recovery copy. Closing or switching videos with unsaved edits offers Save, Discard and Cancel. Finish recordings and save reel edits in the builder before leaving.

## Build and reuse player reels

1. Filter the Clips panel by player and click **Reel builder**. Drag thumbnails into order or use the arrow buttons. Removing a clip from the sequence keeps it in the library.
2. Name the reel, choose title cards and their duration, then click **Save reel**. Choose **New reel** under Project reels to make another selection. Save the project to keep all named reels together.
3. Click **Prepare preview**. Replay Studio renders the sequence locally, including the camera, drawings, holds and narration. Once ready, use the player or click a clip to jump to its chapter. Refresh the preview after changing the sequence.
4. Select **Export MP4** to write the reel to the displayed folder. The temporary preview is separate from the exported file.

## Installation

### Download and Install

1. Download the installer for your platform from the releases page
2. Run the installer and follow the prompts
3. Launch Replay Studio from your applications menu

### Building from Source

```bash
# Clone the repository
git clone <repository-url>
cd replay-studio

# Install dependencies
npm install

# Start development server
npm run dev

# Or build for production
npm run build
```

## First Steps

### 1. Load a Video

There are three ways to load a video:

**Method 1: Drag and Drop** (Easiest)
- Drag a video file from your file explorer
- Drop it anywhere in the Replay Studio window
- The video will load automatically

**Method 2: Open Button**
- Click the "Open Video" button in the top-right corner
- Browse to your video file
- Click "Open"

**Method 3: Recent Files**
- If you've loaded videos before, they'll appear on the welcome screen
- Click any recent file to reload it

### 2. Play Your Video

Once loaded, you can control playback:

- **Play/Pause**: Click the video or press `Space`
- **Timeline**: Click anywhere on the timeline to jump to that time
- **Frame-by-Frame**: Use `←` and `→` arrow keys
- **Jump to Start/End**: Press `Home` or `End`

### Review a play

- Click **Mark** or press `X` during playback. Open **Clips** to jump to a thumbnail, add notes or export. **Layers** uses the same sidebar. Click the active panel again to close it.
- Press `Q` to fit the selected clip. Use `=` and `-` to zoom around the playhead. Drag the ruler to scrub or the ends of the clip to trim. Press `0` for the full game.
- Pan with the lower slider, horizontal scrolling or Shift + wheel. Panning turns off **Follow**. Turn it back on to bring the playhead into view.
- Use the filmstrip button for clickable frame previews, or jump between moments with the adjacent arrows. The upper playback slider always covers the whole video.
- **Focus** hides the sidebar and editing timeline while keeping playback and drawing available. Click **Exit focus** to restore your layout.

### 3. Choose a Drawing Tool

Select a tool from the left sidebar:

- **Pen (P)**: Freehand drawing
- **Arrow (A)**: Draw arrows to point at things
- **Rectangle (R)**: Draw boxes around areas
- **Text (T)**: Add text labels
- **Spotlight (S)**: Highlight specific areas

### 4. Draw Your First Annotation

1. **Pause the video** at the point where you want to add an annotation
2. **Select a tool** (try the Pen tool by pressing `P`)
3. **Choose a color** by opening the color button at the top of the left toolbar
4. **Draw on the video** by clicking and dragging
5. Your annotation appears and will stay visible for 1.5 seconds of video time by default (change it with the Stays chips: Freeze only, 1s, 1.5s, 2s, 4s, To end)

### 5. Navigate Annotations

Annotations are time-based:
- They appear at specific times in the video
- Scrub the timeline to see when annotations appear
- The annotation timeline (below the video) shows all your annotations

## Essential Features

### Setting In/Out Points

Mark a specific section of video for export:

1. Play to your desired start point
2. Press `I` to set the In point (green marker appears)
3. Play to your desired end point
4. Press `O` to set the Out point (red marker appears)
5. Jump between them with `[` and `]` keys

### Using Different Tools

**Pen Tool (P)**
- Click and drag to draw freehand
- Great for circling things or adding arrows
- Release mouse to finish

**Arrow Tool (A)**
- Click where you want the arrow to start
- Drag to where you want it to point
- Release to create the arrow

**Rectangle Tool (R)**
- Click one corner
- Drag to the opposite corner
- Release to create the rectangle

**Text Tool (T)**
- Click where you want the text
- Type your message
- Click outside to finish

**Spotlight Tool (S)**
- Click and drag to create a highlighted area
- Everything outside the spotlight is dimmed
- Great for focusing attention

### Customizing Your Drawings

**Change Color**
- Click any color swatch in the left sidebar
- Or press number keys `1-9` for quick color selection

**Change Stroke Width**
- Click one of the stroke width buttons (circles of different sizes)
- Thicker lines are more visible, thinner for detail

**Undo/Redo**
- Made a mistake? Press `Ctrl+Z` to undo
- Changed your mind? Press `Ctrl+Y` to redo

### Recording Narration

1. Pause on a frame, or let the video play
2. **Hold `N`** (or the mic button beside Freeze and Slow) and talk; release to stop. The first time, allow the microphone when asked
3. Paused, the frame freezes for as long as you talk. Playing, your voice goes over the video and the game sound drops (change it with "Game sound under voice" in the timeline header)
4. Click a clip on the Voice lane to hear it; press `Delete` to remove it

A tap under 0.3 seconds records nothing, and a clip stops by itself at 120 seconds. MP4 exports include your voice; GIFs are silent. Everything stays on your computer.

### Recording a Take

To talk through a whole play, record a take instead of a short clip.

1. Press `Shift+N` (or the Record take button beside the mic button). Press it again to stop. It is a toggle, so you do not hold it
2. Play, pause, step forward a frame at a time and draw while you talk. A pause holds that frame for as long as you stayed on it, and your voice runs through it
3. A take also ends if you go backwards, click or drag the timeline, use a jump key, change the speed, reach the end or out point, or reach 10 minutes. A message tells you why
4. Click a piece of the take on the Voice lane to hear it. `Delete` removes that piece, and the Delete take button removes the whole take

Recording needs the speed control at 1x. Existing voice clips are silent while you record, and the take replaces older voice in the stretch it covers. Undo brings it back. MP4 exports include the take; GIFs are silent. Projects saved by 1.11.0 cannot be opened by 1.10.0.

### Exporting Your Work

When you're ready to save your annotated video:

1. **Click the "Export" button** in the top-right corner
2. **Choose your format**:
   - MP4 for video files
   - GIF for short animations
3. **Select quality**:
   - High (1080p) for best quality
   - Medium (720p) for balanced size/quality
   - Low (480p) for smaller files
4. **Choose what to export**:
   - Toggle "Use In/Out points" to export only selected range
   - Toggle "Include annotations" to export with or without drawings
5. **Click "Export"** and choose where to save

## Keyboard Shortcuts Cheat Sheet

### Most Important

| Key | Action |
|-----|--------|
| `Space` | Play/Pause |
| `P` | Pen tool (draw) |
| `A` | Arrow tool |
| `V` | Select tool (move things) |
| `N` (hold) | Record voice |
| `Shift+N` | Record a take (press again to stop) |
| `I` | Set In point |
| `O` | Set Out point |
| `Ctrl+Z` | Undo |
| `?` | Show all shortcuts |

### Pro Tips

Press `?` at any time to see the full keyboard shortcuts reference!

## Common Workflows

### Creating a Sports Analysis

1. Load game footage
2. Find a play you want to analyze
3. Set In/Out points around the play
4. Use the Pen tool to circle players
5. Use the Arrow tool to show player movement
6. Add Text annotations to label players or plays
7. Export as MP4 to share

### Making a Tutorial

1. Load your screen recording
2. Pause at important moments
3. Use Rectangle tool to highlight UI elements
4. Use Arrow tool to point at buttons
5. Add Text to explain steps
6. Export with annotations to create clear tutorial

### Game Clip Highlighting

1. Load gameplay footage
2. Find your best moments
3. Set In/Out points for each clip
4. Add Spotlight to focus on key action
5. Use Text for commentary
6. Export individual clips or full video

## Tips for Best Results

### Drawing Tips

- **Pause before drawing**: Easier to be precise when video is paused
- **Use Select tool (V)**: Move or resize annotations after creating them
- **Layer your annotations**: Newer drawings appear on top
- **Keep it simple**: Too many annotations can be distracting

### Performance Tips

- **Close other applications**: Free up system resources
- **Use lower quality videos**: If experiencing lag during playback
- **Clear annotations**: Use the trash button to remove all and start fresh
- **Save often**: Use export to save your work periodically

### Export Tips

- **Test first**: Export a short section before exporting the whole video
- **Use In/Out points**: Export only what you need to save time
- **Choose appropriate quality**: High quality = large files
- **Name your files clearly**: Include date or description in filename

## Troubleshooting

### Video Won't Load

- **Check format**: Ensure it's MP4, WebM, AVI, MOV, or MKV
- **Try drag-and-drop**: Sometimes works when file picker doesn't
- **Check file path**: Make sure there are no special characters

### Annotations Disappear

- **Check video time**: Annotations only appear during their time range
- **Scrub timeline**: Use the timeline to see when annotations are visible
- **Check layer**: Make sure annotation isn't behind another

### Performance Issues

- **Close background apps**: Free up RAM and CPU
- **Reduce video quality**: Use a lower resolution source video
- **Clear annotations**: Remove unnecessary annotations
- **Restart app**: Sometimes helps clear memory

## Getting Help

- Press `?` to see keyboard shortcuts
- Check the README.md for detailed documentation
- Look at ARCHITECTURE.md for technical details
- Report issues on GitHub

## Next Steps

Now that you're familiar with the basics:

1. **Explore all the tools**: Try the Spotlight and Magnifier tools
2. **Learn advanced shortcuts**: Memorize J/K/L for professional video navigation
3. **Experiment with colors and styles**: Create your signature annotation style
4. **Share your work**: Export and share your annotated videos

---

**Happy Annotating!**

Visit the full documentation for advanced features and detailed guides.
