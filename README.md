# Lineart Studio

A browser-based photo-to-SVG drawing tool inspired by `lineart.py`. It prepares an image with XDoG, traces it to SVG, lets you draw vectorized brush strokes over the artwork, and records several reveal styles as WebM.

## Run locally

```powershell
npm install
npm start
```

Open [http://localhost:3000](http://localhost:3000). OpenCV.js and VTracer WebAssembly are served locally by the app; the selected photo is processed in the browser and is not uploaded.

## Use

1. Choose a PNG, JPEG, or WebP image.
2. Tune line scale, threshold, and minimum speck size. With **Live line preview** on, the Original card switches to a
   **Lines** view showing the line art for the current settings as you adjust them (no tracing, so it is quick); flip back
   with **Photo**. Turn on **Regenerate the SVG automatically** to trace a moment after you stop adjusting; it pauses
   while you have drawn strokes so they are never replaced without asking.
3. Optionally define a subject boundary directly on the source image with the smooth freehand tool or the point-based spline tool. You can also enter points manually as `x,y x,y x,y` in the original image's pixel coordinates. Everything outside the closed boundary is removed.
4. Optionally enable **Boost detected face details** to locally lift contrast and shadow detail in detected faces. Or enable **Select custom detail regions** and drag rectangles over any subjects to enhance them. Drag inside a custom region to move it, or use its handles to resize it. Turn on **Emphasize selected regions** (available once faces or custom regions are switched on) to concentrate denser, brighter line work inside those regions while making the rest of the image fainter. All options are off by default; detected faces and custom regions are processed in the browser before tracing.
5. Generate the SVG, then download it or draw over the vector artwork.
6. Choose a calligraphy, monoline, marker, or pencil brush and draw with a mouse or pen. Each completed stroke is traced to vector paths immediately.
   Undo and redo strokes with the buttons or Ctrl+Z / Ctrl+Shift+Z (Ctrl+Y also redoes).
7. Choose an animation family (Sketch, Ink, Origami, Vector reveals, Fourier) and then its variant; a one-line
   description of the selected style appears beside the pickers. Play it or record it as a WebM (R starts a recording):
   - Pen sketch (overlap) reveals centerline strokes with overlapping timing.
   - Sequential stroke completes each centerline before starting the next, with a brief pause.
   - Printer scan prints horizontal rows from left to right.
   - Diagonal sweep reveals from the top-left toward the bottom-right.
   - Ink modes (canvas-rendered from the traced paths' real Bézier points):
     国风 Guofeng ink flow (boustrophedon write-in with a flowing wobble and ghost trails),
     水墨 Ink wash bloom (strokes condense out of a dispersed wash),
     书法 Calligraphy write-in (dry-brush strokes, no wobble) and
     墨絵 Sumi-e (key strokes in heavy ink with a halo, detail lightened, soft vignette).
   - Vector reveals: 折纸 Origami fold-out (a red packet unfolding crease by crease in 3D),
     磁吸 Magnetic node snap, 百叶 Venetian louver wipe, 藤蔓 Botanical vine weave and 万花 Kaleidoscope.
     These live in `src/animator/ink-reveals.js`; each has a natural length that is stretched to the chosen duration.
   - Origami designs: the packet plus 天鹅 swan, 鹤 crane, 猫 cat, 蝶 butterfly, 信封 envelope and 星 star, each folded from the
     artwork and unfolded in 3D. Designs are plain fold lists in the `DESIGNS` table of the origami engine in `ink-reveals.js`.
   - Fourier reveals (ported from the FOURIER project, `src/animator/fourier-reveal.js`): the artwork, including your
     brush strokes, is redrawn as one continuous line traced by a chain of up to 600 spinning circles (an FFT of the
     stroke tour). In the flat versions the pen uncovers the SVG line art as it passes, drawing upside down or spinning,
     and rotates upright on the reveal; the 3D versions build an ink-thread sculpture that only lines up into the artwork
     from one viewpoint, which the camera reaches as the line closes before the SVG fades in. Like the other reveals they
     draw on white paper and end on the untouched artwork. A follow-cam, fading trail and vignette keep the picture
     hidden until the last 20% of the duration. The **Fourier settings** panel (shown for these styles) sets the
     number of circles, the 3D depth, and turns the follow-cam, fading trail and vignette on or off; building the
     series shows its progress stage by stage.
   - Set the animation duration from 2 to 120 seconds with the slider, the number box or the 5/10/30/60 s presets.
     **Auto** uses the selected style's natural length and follows style changes. **End hold** sets how long the
     finished artwork stays on screen afterwards (0 to 30 seconds); the preview and the WebM both include it.
   - The playback bar under the animation controls plays, pauses (also Space), scrubs to any moment, loops, and
     stops back to the plain artwork. Ink styles with spring motion settle approximately when you scrub.
   - Recordings show progress with an estimate of the time left and can be cancelled (Cancel button or Esc).
     The file is named after the style and duration, for example `lineart-fourier-3d-orbit-30s.webm`.
   - Recording is frame-exact: every frame is fully rendered for its exact time and encoded with WebCodecs
     (`src/animator/webm-writer.js`), so the WebM always has the full length and every frame, however slow rendering is.
     Browsers without WebCodecs fall back to real-time capture.

Settings (sliders, brush, animation style, duration, Fourier settings and so on) are remembered in this browser between visits.
The status line under the workspace shows what is happening now; one-off events such as an added stroke or a finished
recording appear briefly in the corner of the artwork.

The output SVG uses the source image's width and height. Enable the background option to add a white rectangle. New strokes are included in both the SVG download and the reveal animation. Face detection uses the locally served MediaPipe face-detection package (Apache-2.0); photos are not sent to a remote service.
