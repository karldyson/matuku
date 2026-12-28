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
 * The registries that count their own zones and tell us, and the tokens that
 * they do it with: the list is reporters.json, at the top of the repository.
 * A token is never there, only its SHA-256, which "ds-report.py --new-token"
 * prints for the registry to send us. A token is 32 random octets, so nobody
 * can work it out from that.
 */

import list from "../reporters.json" with { type: "json" };

export interface Reporter {
	// The registry.
	by: string;
	// The zones that it may report on: TLDs, and zones below them that names
	// are registered in, such as com.example.
	zones: string[];
	// The SHA-256 of its token, in hexadecimal.
	sha256: string;
}

export const REPORTERS: Reporter[] = list;

// Tokens as ds-report.py makes them, and the Worker for its own Container.
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

// The token in an Authorization header, or null.
export function bearer(header: string | null): string | null {
	const token = /^Bearer +(\S+)$/i.exec(header ?? "")?.[1] ?? "";
	return TOKEN.test(token) ? token : null;
}

export function newToken(): string {
	const octets = crypto.getRandomValues(new Uint8Array(32));
	return btoa(String.fromCharCode(...octets)).replace(/\+/g, "-")
	    .replace(/\//g, "_").replace(/=+$/, "");
}

export async function hashOf(token: string): Promise<string> {
	return [...new Uint8Array(await crypto.subtle.digest("SHA-256",
	    new TextEncoder().encode(token)))]
	    .map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Why an entry is not one that we can use, or null.
export function wrong(r: Reporter): string | null {
	if (r.by === "")
		return "it does not say whose it is";
	if (r.zones.length === 0 || !r.zones.every((z) => z.length < 254 &&
	    z.split(".").every((l) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/
		.test(l))))
		return "its zones are not all names in lower case with no final dot";
	return /^[0-9a-f]{64}$/.test(r.sha256) ? null :
	    "its SHA-256 is not one";
}
