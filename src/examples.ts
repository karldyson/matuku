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
 * Single domains that we look up every day, whether or not we can read the
 * zone that they are in: the list is examples.json, at the top of the
 * repository (decision 0008). It never says what we expect to find, since
 * the DNS says that.
 */

import list from "../examples.json" with { type: "json" };
import { KNOWN_BELOW } from "./below.ts";

// How a domain's DS records got into the registry's zone. These are different
// doors, and one may be open while another is shut.
export const WAYS = {
	registrar: "Through a registrar",
	cds: "Through CDS",
	// The registry then makes the DS record.
	cdnskey: "Through CDNSKEY, so the registry chose the digest type",
	// The entry's notes can say what it was.
	other: "In some other way",
	unknown: "We do not know how it got in",
} as const;

export interface Example {
	// In lower case, with no final dot.
	domain: string;
	how: keyof typeof WAYS;
	// Anything else that is worth knowing, in the owner's words. Only the
	// site's JSON has them, for now (Joe, 30 December 2026).
	notes?: string;
	// Whose it is, if they asked for it to be here. The list is public, but the
	// site never shows the address, and shows the name only if credit is true
	// (Joe, 29 December 2026).
	owner?: { name: string; email?: string; credit?: boolean };
	// Where its owner made it public, if they are not named above.
	source?: string;
	// One of our own, for tests, which is looked up every hour.
	ours?: boolean;
}

export const EXAMPLES = list as Example[];

const NAME = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

const unknown = (o: object, known: string[]): string[] =>
    Object.keys(o).filter((k) => !known.includes(k));

// Why an entry is not one that we can use, or null. The tests hold the list to
// it.
export function wrongExample(e: Example, below = KNOWN_BELOW): string | null {
	if (!NAME.test(e.domain) || e.domain.length > 253)
		return "it is not a domain name";
	if (below.includes(e.domain))
		return "it is a registry\u2019s own zone";
	if (!Object.hasOwn(WAYS, e.how))
		return "it does not say how it got in";
	if (e.notes !== undefined &&
	    (typeof e.notes !== "string" || e.notes.trim() === ""))
		return "its notes say nothing";
	// Most likely the notes, put in the wrong place.
	const odd = [...unknown(e, ["domain", "how", "notes", "owner", "source",
	    "ours"]), ...unknown(e.owner ?? {}, ["name", "email", "credit"])];
	if (odd.length > 0)
		return `it has a key that does not belong there: ${odd[0]}`;
	if (e.owner !== undefined && !/^\S+( \S+)*$/.test(e.owner.name))
		return "its owner has no name, or one with odd spaces";
	if (e.owner?.email !== undefined && !/^[^\s@]+@[^\s@]+$/.test(e.owner.email))
		return "that is not an e-mail address";
	if (e.source === undefined ? !e.ours && e.owner === undefined :
	    !e.source.startsWith("https://"))
		return "it does not say whose it is, or where it was made public";
	return null;
}
