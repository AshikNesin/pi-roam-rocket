// Proof media storage: Rocket's own copies of screenshots and recordings in the Pi's data directory, one folder per
// task. File types are verified by magic bytes, never by filename, and only images and video are accepted.

import { mkdir, open, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { EVIDENCE_BYTES, type Evidence } from "../contract.ts";

/** Maximum total media bytes kept for a single task. */
const TASK_BYTES = 400 * 1024 * 1024;

const NAME = /^[0-9a-f-]{36}$/;

/** Directory holding kept proof files for `thing`. */
export const folderOf = (dataDir: string, thing: string): string =>
	join(dataDir, "rocket-proof", thing.replace(/[^\w.-]/g, "_"));

/** Detects MIME type from magic bytes; returns `undefined` for unsupported formats. */
export function typeOf(head: Uint8Array): string | undefined {
	const text = Buffer.from(head.subarray(0, 16)).toString("latin1");
	if (text.startsWith("\x89PNG")) return "image/png";
	if (text.startsWith("\xff\xd8\xff")) return "image/jpeg";
	if (text.startsWith("GIF8")) return "image/gif";
	if (text.startsWith("RIFF") && text.slice(8, 12) === "WEBP") return "image/webp";
	if (text.startsWith("\x1aE\xdf\xa3")) return "video/webm";
	if (text.slice(4, 8) === "ftyp") return "video/mp4";
	return undefined;
}

/** Appends a chunk at `at` to file `id`; commits it on `last`. Returns an error message or `undefined`. */
export async function addPiece(
	folder: string,
	{ id, at, bytes, last }: { id: string; at: number; bytes: Uint8Array; last: boolean },
): Promise<string | undefined> {
	if (!NAME.test(id)) return "That is no file's id.";
	const part = join(folder, `${id}.part`);
	if (at === 0) {
		if (typeOf(bytes) === undefined) return "Only pictures (PNG, JPEG, WebP, GIF) and video (MP4, WebM) are kept.";
		await mkdir(folder, { recursive: true, mode: 0o700 });
		let taken = 0;
		for (const name of await readdir(folder)) taken += (await stat(join(folder, name))).size;
		if (taken > TASK_BYTES) return "This task has no room for more files.";
		await writeFile(part, bytes, { mode: 0o600 });
	} else {
		const size = (await stat(part).catch(() => undefined))?.size;
		if (size !== at) return "The file's pieces came out of order.";
		if (at + bytes.length > EVIDENCE_BYTES) {
			await rm(part, { force: true });
			return `A file can be at most ${EVIDENCE_BYTES / 1024 / 1024} MB.`;
		}
		await writeFile(part, bytes, { flag: "a" });
	}
	if (last) await rename(part, join(folder, id));
	return undefined;
}

/** Reads up to `length` bytes of `id` starting at `from`; returns `undefined` if not stored. */
export async function readPiece(
	folder: string,
	id: string,
	from: number,
	length: number,
): Promise<{ bytes: Uint8Array; size: number } | undefined> {
	if (!NAME.test(id)) return undefined;
	const file = await open(join(folder, id)).catch(() => undefined);
	if (file === undefined) return undefined;
	try {
		const { size } = await file.stat();
		const bytes = new Uint8Array(Math.max(0, Math.min(length, size - from)));
		if (bytes.length > 0) await file.read(bytes, 0, bytes.length, from);
		return { bytes, size };
	} finally {
		await file.close();
	}
}

/** Resolves metadata for kept files named in `given`, skipping any missing or invalid files. */
export async function described(
	folder: string,
	given: readonly { readonly id: string; readonly caption: string }[],
): Promise<Evidence[]> {
	const kept: Evidence[] = [];
	for (const { id, caption } of given) {
		const head = await readPiece(folder, id, 0, 16);
		const type = head === undefined ? undefined : typeOf(head.bytes);
		if (head !== undefined && type !== undefined) kept.push({ id, caption: caption.trim(), type, size: head.size });
	}
	return kept;
}

/** Deletes files in `folder` that are no longer referenced by any kept proof entry. */
export async function prune(folder: string, named: ReadonlySet<string>): Promise<void> {
	for (const name of await readdir(folder).catch(() => [] as string[]))
		if (!named.has(name)) await rm(join(folder, name), { force: true });
}

/** Deletes files uploaded for a hand-over that was refused. */
export async function drop(folder: string, given: readonly { readonly id: string }[]): Promise<void> {
	for (const { id } of given) if (NAME.test(id)) await rm(join(folder, id), { force: true });
}
