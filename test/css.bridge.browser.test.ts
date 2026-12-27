// Rocket's CSS bridge: Elanor controls placed inside `.app` keep Elanor's own styling (border, background, padding,
// radius, icon size and fill) instead of Rocket's low-layer resets, and Rocket's own inline SVGs keep their 1rem look.
// Runs in both themes and at phone and desktop widths; skipped unless browser tests are asked for.

import assert from "node:assert/strict";
import { it } from "node:test";
import { BROWSER_SKIP, DESKTOP, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { openRocket } from "./projects-fixture.ts";

const OPTIONS = { skip: BROWSER_SKIP, timeout: 90_000 } as const;

type ProbeStyles = {
	readonly button: {
		readonly borderTopWidth: string;
		readonly backgroundColor: string;
		readonly borderRadius: string;
		readonly paddingBlockStart: string;
		readonly paddingInlineStart: string;
		readonly fontSize: string;
	};
	readonly input: {
		readonly borderTopWidth: string;
		readonly backgroundColor: string;
		readonly borderRadius: string;
		readonly paddingBlockStart: string;
		readonly paddingInlineStart: string;
		readonly fontSize: string;
	};
	readonly segmented: {
		readonly borderRadius: string;
		readonly backgroundColor: string;
		readonly paddingBlockStart: string;
	};
	readonly item: {
		readonly borderTopWidth: string;
		readonly borderRadius: string;
		readonly paddingInlineStart: string;
		readonly backgroundColor: string;
	};
	readonly iconButton: {
		readonly borderRadius: string;
		readonly backgroundColor: string;
	};
	readonly iconSvg: { readonly width: string; readonly height: string; readonly fill: string };
	readonly ownSvg: { readonly width: string; readonly fill: string };
	readonly tokens: {
		readonly radius: string;
		readonly icon: string;
		readonly primaryHover: string;
		readonly feedback: string;
	};
};

const READ_PROBE = `(() => {
	const box = document.querySelector('#css-bridge-probe');
	if (box === null) throw new Error('the CSS bridge probe is missing');
	const read = (name) => {
		const el = box.querySelector('[data-probe="' + name + '"]');
		if (el === null) throw new Error('the CSS bridge probe has no ' + name);
		const c = getComputedStyle(el);
		return {
			width: c.width,
			height: c.height,
			fill: c.fill,
			borderTopWidth: c.borderTopWidth,
			backgroundColor: c.backgroundColor,
			borderRadius: c.borderTopLeftRadius,
			paddingBlockStart: c.paddingBlockStart,
			paddingInlineStart: c.paddingInlineStart,
			fontSize: c.fontSize,
		};
	};
	const cs = getComputedStyle(box);
	return {
		button: read('button'),
		input: read('input'),
		segmented: read('segmented'),
		item: read('item'),
		iconButton: read('icon-button'),
		iconSvg: read('icon-svg'),
		ownSvg: read('own-svg'),
		tokens: {
			radius: cs.getPropertyValue('--semantic-dimension-radius-small').trim(),
			icon: cs.getPropertyValue('--semantic-dimension-size-icon').trim(),
			primaryHover: cs.getPropertyValue('--semantic-color-background-fill-primary-hover').trim(),
			feedback: cs.getPropertyValue('--semantic-transition-feedback').trim(),
		},
	};
})()`;

/** Builds small elements with Elanor's own classes and data attributes inside Rocket's `.app` root. */
const SETUP_PROBE = `(() => {
	const app = document.querySelector('[data-rocket-app]');
	if (app === null) throw new Error('Rocket did not render');
	const findClass = (part) => {
		const found = new Set();
		const walk = (rules) => {
			for (const rule of rules) {
				if (rule.cssRules !== undefined) walk(rule.cssRules);
				if (rule.selectorText !== undefined && rule.selectorText.includes(part)) {
					for (const token of rule.selectorText.split(/[^A-Za-z0-9_-]/)) {
						if (token === part || token.startsWith(part + '__')) found.add(token);
					}
				}
			}
		};
		for (const sheet of document.styleSheets) {
			try { walk(sheet.cssRules); } catch {}
		}
		const first = [...found][0];
		if (first === undefined) throw new Error('no Elanor class for ' + part);
		return first;
	};
	const box = document.createElement('div');
	box.id = 'css-bridge-probe';
	app.appendChild(box);

	const button = document.createElement('button');
	button.className = findClass('button-module_root');
	button.dataset.hierarchy = 'primary';
	button.dataset.semantic = 'neutral';
	button.dataset.probe = 'button';
	button.textContent = 'Save';
	box.appendChild(button);

	const input = document.createElement('input');
	input.className = findClass('input-module_control');
	input.dataset.probe = 'input';
	box.appendChild(input);

	const segmented = document.createElement('div');
	segmented.className = findClass('segmented-control-module_root');
	segmented.dataset.probe = 'segmented';
	const item = document.createElement('button');
	item.className = findClass('segmented-control-module_item');
	item.dataset.pressed = '';
	item.dataset.probe = 'item';
	item.textContent = 'One';
	segmented.appendChild(item);
	box.appendChild(segmented);

	const iconButton = document.createElement('button');
	iconButton.className = findClass('icon-button-module_root');
	iconButton.dataset.iconButton = '';
	iconButton.dataset.density = 'compact';
	iconButton.dataset.hierarchy = 'tertiary';
	iconButton.dataset.semantic = 'neutral';
	iconButton.dataset.probe = 'icon-button';
	const iconSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	iconSvg.setAttribute('width', '24');
	iconSvg.setAttribute('height', '24');
	iconSvg.setAttribute('fill', 'none');
	iconSvg.setAttribute('viewBox', '0 0 24 24');
	iconSvg.dataset.probe = 'icon-svg';
	iconButton.appendChild(iconSvg);
	box.appendChild(iconButton);

	// A Rocket-owned inline SVG: the scoped reset still gives it Rocket's 1rem, currentColor look.
	const ownSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	ownSvg.setAttribute('width', '24');
	ownSvg.setAttribute('height', '24');
	ownSvg.setAttribute('fill', 'none');
	ownSvg.dataset.probe = 'own-svg';
	box.appendChild(ownSvg);

	return true;
})()`;

const setTheme = (browser: Awaited<ReturnType<typeof openRocket>>["browser"], theme: "dark" | "light") =>
	browser.evaluate(
		`document.documentElement.dataset.colorScheme = ${JSON.stringify(theme)}; new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))`,
	);

it("keeps Elanor controls inside .app styled in both themes and widths", OPTIONS, async () => {
	const rocket = await openRocket();
	const { browser } = rocket;
	try {
		await rocket.open();
		await browser.evaluate(SETUP_PROBE);

		const check = (styles: ProbeStyles): void => {
			// Elanor Button: primary fill, 8px Rocket radius, Rocket's dense control padding, Elanor's 15px type.
			assert.equal(styles.button.borderTopWidth, "0px");
			assert.notEqual(styles.button.backgroundColor, "rgba(0, 0, 0, 0)", "the button keeps its Elanor fill");
			assert.equal(styles.button.borderRadius, "8px");
			assert.equal(styles.button.paddingBlockStart, "6px");
			assert.equal(styles.button.paddingInlineStart, "10px");
			assert.equal(styles.button.fontSize, "15px");

			// Elanor Input: border, background, padding and dense font survive Rocket's element reset.
			assert.equal(styles.input.borderTopWidth, "1px");
			assert.equal(styles.input.borderRadius, "8px");
			assert.equal(styles.input.paddingBlockStart, "5px");
			assert.equal(styles.input.paddingInlineStart, "9px");
			assert.notEqual(styles.input.backgroundColor, "rgba(0, 0, 0, 0)");
			assert.equal(styles.input.fontSize, "15px");

			// Elanor SegmentedControl: its group and pressed item keep their fills and dense padding.
			assert.equal(styles.segmented.borderRadius, "8px");
			assert.equal(styles.segmented.paddingBlockStart, "2px");
			assert.notEqual(styles.segmented.backgroundColor, "rgba(0, 0, 0, 0)");
			assert.equal(styles.item.borderTopWidth, "0px");
			assert.equal(styles.item.borderRadius, "8px");
			assert.equal(styles.item.paddingInlineStart, "10px");
			assert.notEqual(styles.item.backgroundColor, "rgba(0, 0, 0, 0)");

			// Elanor IconButton: its SVG gets the icon token (not Rocket's 1rem) and keeps fill="none".
			assert.equal(styles.iconButton.borderRadius, "8px");
			assert.equal(styles.iconButton.backgroundColor, "rgba(0, 0, 0, 0)");
			assert.equal(styles.iconSvg.width, "18px");
			assert.equal(styles.iconSvg.height, "18px");
			assert.equal(styles.iconSvg.fill, "none");

			// Rocket's own inline SVG still uses the scoped 1rem/currentColor reset.
			assert.equal(styles.ownSvg.width, "16px");
			assert.notEqual(styles.ownSvg.fill, "none");

			assert.equal(styles.tokens.radius, ".5rem");
			assert.equal(styles.tokens.icon, "1.125rem");
			assert.notEqual(styles.tokens.primaryHover, "");
			assert.notEqual(styles.tokens.feedback, "");
		};

		const dark = await browser.evaluate<ProbeStyles>(READ_PROBE);
		check(dark);

		await setTheme(browser, "light");
		const light = await browser.evaluate<ProbeStyles>(READ_PROBE);
		check(light);
		assert.notEqual(light.button.backgroundColor, dark.button.backgroundColor, "button colour follows the theme");
		assert.notEqual(light.input.backgroundColor, dark.input.backgroundColor, "input colour follows the theme");
		assert.equal(light.iconSvg.width, "18px");
		assert.equal(light.iconSvg.fill, "none");

		await setTheme(browser, "dark");

		// Narrow and wide layouts keep the same control tokens and Elanor styles.
		await browser.size(PHONE);
		assert.ok((await browser.evaluate<number>("window.innerWidth")) <= 500);
		const phone = await browser.evaluate<ProbeStyles>(READ_PROBE);
		check(phone);

		await browser.size(DESKTOP);
		assert.ok((await browser.evaluate<number>("window.innerWidth")) >= 1000);
		const desktop = await browser.evaluate<ProbeStyles>(READ_PROBE);
		check(desktop);
	} finally {
		await rocket.close();
	}
});
