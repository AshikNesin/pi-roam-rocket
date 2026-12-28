# The demo film and the README's pictures

`docs/demo/rocket.mp4` and `docs/screenshots` are made from the running app: a test Pi Roam with Rocket installed, a
scripted model, and stand-ins for `gh` and `npm`. Nothing on screen is drawn by hand except the film's captions, pointer
and end card.

Needs the Node version in `package.json`, Playwright, ffmpeg and, for the music, numpy.

```sh
export CHROMIUM_BIN=/path/to/chrome

# 1. Run the app through the story and take its stills and pictures (about two minutes). FAST=1 types in one go.
PI_ROAM_BROWSER_TESTS=1 SHOTS=$PWD/.film/shots node --import @earendil-works/pi-roam/v1/testing/register scripts/demo/stage.ts

# 2. The README's pictures.
for one in .film/shots/readme/*.png; do
  ffmpeg -v error -y -i "$one" -vf scale=1920:-1:flags=lanczos -quality 86 "docs/screenshots/$(basename "$one" .png).webp"
done

# 3. Look at a few moments of the film, in seconds.
SHOTS=.film/shots FRAMES=.film/look node scripts/demo/render.mjs --at 2.5,16.5,44.5

# 4. Render it, with an optional WAV as its score.
python3 scripts/demo/score.py calm .film/score.wav
SHOTS=.film/shots FRAMES=.film/frames SCORE=.film/score.wav FPS=30 OUT=.film/rocket.mp4 node scripts/demo/render.mjs

# 5. The copy in this repository is lighter, and its poster is one of its frames.
ffmpeg -i .film/rocket.mp4 -c:v libx264 -crf 23 -tune animation -c:a aac -b:a 128k -movflags +faststart docs/demo/rocket.mp4
ffmpeg -ss 9.2 -i docs/demo/rocket.mp4 -frames:v 1 -q:v 3 docs/demo/poster.jpg
```

A step that never comes stops step 1 after 40 seconds (`LIMIT`), with a picture of where it stopped in
`.film/shots/stopped.png`.

`stage.ts` holds the story: the projects, what the model answers, and each still. `film.html` holds the edit: what is
shown when, where the camera looks, and the captions.

`score.py` composes the music: the film has `calm`, a soft piano, and `lofi` and `pulse` are there to swap in. Each is 65
seconds in two-second bars, with its last chord on the logo.
