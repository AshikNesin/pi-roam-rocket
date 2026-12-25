// Draws film.html frame by frame. `node render.mjs --at 1,4.5` takes single moments; without it, every frame of the
// film, shared between a few pages, then the picture and SCORE (a WAV, if given) as one MP4 at OUT.

import { spawnSync } from "node:child_process";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const { SHOTS, FRAMES, OUT = "rocket.mp4", SCORE, FPS = "60", PAGES = "4" } = process.env;
const fps = Number(FPS);
// JPEG frames are full-range BT.601; the film is BT.709. Unsaid, ffmpeg guesses, and white comes out green.
const COLOURS =
	"scale=in_color_matrix=bt601:in_range=pc:out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int+bicubic,format=yuv420p";

const icon = await readFile(join(ROOT, "node_modules/@earendil-works/elanor-icons-react/dist/bolt.js"), "utf8");
const bolt = /"0 -960 960 960", "([^"]+)"/.exec(icon)[1];
const film = async () => {
	const files = (await readdir(SHOTS)).filter((one) => one.endsWith(".png")).map((one) => one.slice(0, -4));
	return JSON.stringify({ ...JSON.parse(await readFile(join(SHOTS, "marks.json"), "utf8")), files, bolt });
};
const TYPES = { html: "text/html", png: "image/png", woff2: "font/woff2", json: "application/json" };
const server = createServer(async (request, response) => {
	const path = decodeURIComponent(new URL(request.url, "http://film").pathname);
	try {
		const body =
			path === "/film.json"
				? await film()
				: await readFile(path.startsWith("/shots/") ? join(SHOTS, path.slice(7)) : join(ROOT, path));
		response.writeHead(200, { "content-type": TYPES[path.split(".").at(-1)] ?? "text/plain" }).end(body);
	} catch {
		response.writeHead(404).end();
	}
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${server.address().port}/scripts/demo/film.html`;
await mkdir(FRAMES, { recursive: true });

const browser = await chromium.launch();
const open = async () => {
	const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
	page.on("pageerror", (error) => console.error(String(error)));
	await page.goto(url);
	await page.waitForFunction("window.ready === true");
	return page;
};
const take = async (page, t, name) => {
	await page.evaluate((now) => window.draw(now), t);
	await page.screenshot({ path: join(FRAMES, `${name}.jpg`), type: "jpeg", quality: 97 });
};

const at = process.argv.indexOf("--at");
if (at > 0) {
	const page = await open();
	for (const t of process.argv[at + 1].split(",")) await take(page, Number(t), `at-${t.padStart(5, "0")}`);
} else {
	const first = await open();
	const total = Math.round((await first.evaluate("window.LENGTH")) * fps);
	const pages = [first, ...(await Promise.all(Array.from({ length: Number(PAGES) - 1 }, open)))];
	const size = Math.ceil(total / pages.length);
	await Promise.all(
		pages.map(async (page, n) => {
			for (let frame = n * size; frame < Math.min(total, (n + 1) * size); frame++)
				await take(page, frame / fps, String(frame).padStart(5, "0"));
		}),
	);
	const sound = SCORE ? ["-i", SCORE, "-c:a", "aac", "-b:a", "192k", "-shortest"] : [];
	const [input, ...audio] = sound.length > 0 ? [sound.slice(0, 2), ...sound.slice(2)] : [[]];
	const made = spawnSync(
		"ffmpeg",
		["-v", "error", "-y", "-framerate", FPS, "-i", join(FRAMES, "%05d.jpg"), ...input, "-c:v", "libx264"].concat(
			["-preset", "medium", "-crf", "17", "-vf", COLOURS],
			["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"],
			audio,
			["-movflags", "+faststart", OUT],
		),
		{ stdio: "inherit" },
	);
	process.exitCode = made.status ?? 1;
}
await browser.close();
server.close();
