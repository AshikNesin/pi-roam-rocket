// Rocket's mark: the original climbing rocket with a square of thrust behind it, kept in step with docs/logo and
// drawn in the colour of its words at 1em.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { RocketMark } from "../src/web/components/logo.tsx";

const MARK_PATHS = ["M56 8C40 8 29 12 21 20L9 32H32V55L44 43C52 35 56 24 56 8Z", "M12 42H22V52H12Z"];

it("draws Rocket's original climbing-rocket mark, matching docs/logo", async () => {
	const markup = renderToStaticMarkup(RocketMark());
	assert.ok(markup.includes('aria-hidden="true"'));
	assert.ok(markup.includes('viewBox="0 0 64 64"'));
	assert.ok(markup.includes('height="1em"'));
	assert.ok(markup.includes('width="1em"'));
	assert.ok(markup.includes('fill="currentColor"'));
	assert.ok(markup.includes('stroke="currentColor"'));
	assert.ok(markup.includes('stroke-linejoin="round"'));
	assert.ok(markup.includes('stroke-width="4"'));
	for (const d of MARK_PATHS) assert.ok(markup.includes(`d="${d}"`), `RocketMark has path ${d}`);
	for (const file of ["mark.svg", "mark-light.svg", "icon.svg"]) {
		const svg = await readFile(new URL(`../docs/logo/${file}`, import.meta.url), "utf8");
		for (const d of MARK_PATHS) assert.ok(svg.includes(`d="${d}"`), `docs/logo/${file} has path ${d}`);
	}
});
