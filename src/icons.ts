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
 * The gull and the icons made from it, and the manifest that tells a phone
 * how to keep the site on its home screen: what is served at each address.
 * The drawings are in src/art.data.ts and are not under the licence above:
 * see LICENCE.artwork.
 */

import { FAVICON, FAVICON_ICO, GULL, ICON_180, ICON_192, ICON_512 } from
    "./art.data.ts";

const bytes = (base64: string): Uint8Array =>
    Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
const png = (base64: string) =>
    ({ type: "image/png", body: bytes(base64) });

const large = { src: "/icon-512.png", sizes: "512x512", type: "image/png" };
const MANIFEST = {
	id: "/",
	name: "tldparams",
	short_name: "tldparams",
	description: "Which DNSSEC algorithms and digest types can you use in " +
	    "a DS record, and in which top-level domains?",
	lang: "en",
	start_url: "/",
	scope: "/",
	display: "standalone",
	background_color: "#ffffff",
	theme_color: "#ffffff",
	// The gull's head is well inside the circle that a maskable icon has to
	// keep to, and only reeds are lost outside it.
	icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" },
	    large, { ...large, purpose: "maskable" }],
};

export const ICONS: Record<string,
    { type: string; body: Uint8Array | string }> = {
	"/gull.svg": { type: "image/svg+xml", body: GULL },
	"/favicon.svg": { type: "image/svg+xml", body: FAVICON },
	"/favicon.ico": { type: "image/x-icon", body: bytes(FAVICON_ICO) },
	"/apple-touch-icon.png": png(ICON_180),
	"/icon-192.png": png(ICON_192),
	"/icon-512.png": png(ICON_512),
	"/site.webmanifest": { type: "application/manifest+json",
	    body: JSON.stringify(MANIFEST, null, 1) + "\n" },
};

// For every page's head. Safari takes the ICO, since it wants no SVG.
export const ICON_LINKS = `<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">`;
