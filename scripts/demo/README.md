# The demo film

`docs/demo/rocket.mp4` is made from the running app: a test Pi Roam with Rocket installed, a scripted model, and
stand-ins for `gh` and `npm`. Nothing on screen is drawn by hand except the captions, the pointer and the end card.

```sh
export CHROMIUM_BIN=/path/to/chrome

# 1. Run the app through the story and take its stills (about a minute and a half).
PI_ROAM_BROWSER_TESTS=1 SHOTS=$PWD/.film/shots LIMIT=100 node --import @earendil-works/pi-roam/v1/testing/register scripts/demo/stage.ts

# 2. Look at a few moments, in seconds.
SHOTS=.film/shots FRAMES=.film/look node scripts/demo/render.mjs --at 2.5,16.5,44.5

# 3. Render it, with an optional WAV as its score. Needs Playwright and ffmpeg.
python3 scripts/demo/score.py calm .film/score.wav
SHOTS=.film/shots FRAMES=.film/frames SCORE=.film/score.wav OUT=.film/rocket.mp4 node scripts/demo/render.mjs

# 4. The copy in this repository is lighter: 30 frames a second.
ffmpeg -i .film/rocket.mp4 -r 30 -c:v libx264 -crf 23 -tune animation -c:a aac -b:a 128k -movflags +faststart docs/demo/rocket.mp4
```

`film.html` holds the edit: what is shown when, where the camera looks, and the captions.

`score.py` composes the music (needs numpy): the film has `calm`, a soft piano, and `lofi` and `pulse` are there to swap
in. Each is 53 seconds in two-second bars, with its last chord on the logo.
