/*
 * Copyright (c) 2026 Joe Abley
 *
 * Permission to use, copy, modify, and distribute this software for any
 * purpose with or without fee is hereby granted, provided that the above
 * copyright notice and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
 * WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
 * MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
 * ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
 * WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
 * ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
 * OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
 *
 * Where any part of this software is not protected by copyright, the
 * author claims no rights in it, and anyone may use, copy, modify and
 * distribute it for any purpose without restriction. The disclaimer
 * above applies to it too.
 */

/*
 * Builds src/art.data.ts from what is in art/: `make art`. A test holds
 * the two equal. With "favicon", it prints art/favicon.svg instead, which
 * `make icons` starts from.
 */

import { readFileSync, writeFileSync } from "node:fs";

export const FILE = "src/art.data.ts";

const gull = (dir: string): string =>
    // Served without its comments, which are for its drawers.
    readFileSync(`${dir}/matuku.svg`, "utf8")
    .replace(/[ \t]*<!--[\s\S]*?-->\n?/g, "");

// The gull's head alone: the reeds are only a blur in a browser's tab.
export function favicon(dir = "art"): string {
	const whole = 'viewBox="106 6 112 112" width="560" height="560"';
	const svg = gull(dir);
	if (!svg.includes(whole))
		throw new Error("art/matuku.svg has another size");
	return svg.replace(whole, 'viewBox="133 11 58 58"');
}

// PNGs in an ICO, as every browser since Windows Vista reads them.
export function ico(images: [number, Buffer][]): Buffer {
	const head = Buffer.alloc(6 + 16 * images.length);
	head.writeUInt16LE(1, 2);	// an icon
	head.writeUInt16LE(images.length, 4);
	let start = head.length;
	for (const [i, [size, png]] of images.entries()) {
		const at = 6 + 16 * i;
		head[at] = size;
		head[at + 1] = size;
		head.writeUInt16LE(1, at + 4);	// colour planes
		head.writeUInt16LE(32, at + 6);	// bits per pixel
		head.writeUInt32LE(png.length, at + 8);
		head.writeUInt32LE(start, at + 12);
		start += png.length;
	}
	return Buffer.concat([head, ...images.map(([, png]) => png)]);
}

export function render(dir = "art"): string {
	const file = (name: string): Buffer => readFileSync(`${dir}/${name}`);
	const base64 = (b: Buffer): string => `"${b.toString("base64")}"`;
	return `/*
 * Copyright (c) 2026 Joe Abley. All rights reserved.
 *
 * The gull, from art/: not under the ISC licence. See LICENCE.artwork.
 *
 * Made by tools/art.ts from art/: do not edit it by hand.
 */

export const GULL = ${JSON.stringify(gull(dir))};

export const FAVICON = ${JSON.stringify(file("favicon.svg").toString())};

// These are in base64.
export const FAVICON_ICO = ${base64(ico([[16, file("favicon-16.png")],
	    [32, file("favicon-32.png")]]))};
export const ICON_180 = ${base64(file("icon-180.png"))};
export const ICON_192 = ${base64(file("icon-192.png"))};
export const ICON_512 = ${base64(file("icon-512.png"))};
`;
}

if (import.meta.main) {
	if (process.argv[2] === "favicon")
		process.stdout.write(favicon());
	else
		writeFileSync(FILE, render());
}
