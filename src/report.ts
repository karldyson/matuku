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
 * A report on a zone, as container/ds-report.py makes it: JSON, posted to
 * /report by our own Container and by registries alike. It comes from outside,
 * so every member is checked. Members that we do not know are ignored, so
 * that a later version of the script can add to it.
 */

export interface Pair {
	algorithm: number;
	digestType: number;
	delegations: number;
}

// A few names with a DS of a pair, for src/proof.ts to look up. They must
// never be logged, nor stored, except the one that proves the pair.
export interface Candidates {
	algorithm: number;
	digestType: number;
	names: string[];
}

// How a zone was read: by us, from CZDS or by a zone transfer, or by its
// registry, which told us what it counted.
export type Source = "czds" | "axfr" | "registry";

// What was counted in a zone.
export interface Counts {
	serial: number;
	records: number;
	// Lines that were not whole records.
	unreadable: number;
	soas: number;
	// The type of the last record.
	lastType: string;
	delegations: number;
	signed: number;
	pairs: Pair[];
	candidates: Candidates[];
}

export interface Report {
	// A TLD without its final dot, or "." for the root zone.
	zone: string;
	source: Source;
	started: number;
	finished: number;
	// Why there are no counts, or null if there are.
	error: string | null;
	counts: Counts | null;
}

// Why a report was refused, in words for whoever sent it. They never have
// anything from the report in them.
export class ReportError extends Error {
}

// No zone can have more pairs than this, whatever its registry accepts.
const MAX_PAIRS = 65_536;
export const MAX_NAMES = 8;

const ZONE = /^(\.|([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?\.)+)$/;
const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
const TYPE = /^[A-Z0-9-]{1,16}$/;
const ERROR = /^[ -~]{1,200}$/;
const NAME = /^[!-~]{1,1024}$/;

type Members = Record<string, unknown>;

function members(value: unknown, what: string): Members {
	if (typeof value !== "object" || value === null || Array.isArray(value))
		throw new ReportError(`${what} is not an object`);
	return value as Members;
}

function whole(from: Members, name: string, max = Number.MAX_SAFE_INTEGER):
    number {
	const n = from[name];
	if (typeof n !== "number" || !Number.isInteger(n) || n < 0 || n > max)
		throw new ReportError(`"${name}" is not a number that it can be`);
	return n;
}

function words(from: Members, name: string, pattern: RegExp): string {
	const s = from[name];
	if (typeof s !== "string" || !pattern.test(s))
		throw new ReportError(`"${name}" is not what it should be`);
	return s;
}

function time(from: Members, name: string): number {
	const at = Date.parse(words(from, name, TIME));
	if (Number.isNaN(at))
		throw new ReportError(`"${name}" is not a time`);
	return at;
}

export function parseReport(text: string, source: Source): Report {
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		throw new ReportError("that is not JSON");
	}
	const r = members(parsed, "the report");
	if (r.version !== 1)
		throw new ReportError("only version 1 of the report is understood");
	const zone = words(r, "zone", ZONE);
	const report: Report = {
		zone: zone === "." ? zone : zone.slice(0, -1),
		source, started: time(r, "started"), finished: time(r, "finished"),
		error: null, counts: null,
	};
	if (r.ok === false)
		return { ...report, error: words(r, "error", ERROR) };
	if (r.ok !== true)
		throw new ReportError('"ok" is neither true nor false');
	return { ...report, counts: {
		serial: whole(r, "serial", 2 ** 32 - 1),
		records: whole(r, "records"),
		unreadable: whole(r, "unreadable"),
		soas: whole(r, "soas"),
		lastType: words(r, "last_type", TYPE),
		delegations: whole(r, "delegations"),
		signed: whole(r, "signed"),
		...pairsOf(r, zone),
	} };
}

function pairsOf(r: Members, zone: string):
    { pairs: Pair[]; candidates: Candidates[] } {
	if (!Array.isArray(r.ds) || r.ds.length > MAX_PAIRS)
		throw new ReportError('"ds" is not a list that it can be');
	const pairs: Pair[] = [];
	const candidates: Candidates[] = [];
	const seen = new Set<number>();
	const under = zone === "." ? "." : `.${zone}`;
	for (const item of r.ds) {
		const d = members(item, 'an item of "ds"');
		const algorithm = whole(d, "algorithm", 255);
		const digestType = whole(d, "digest_type", 255);
		const delegations = whole(d, "delegations");
		if (delegations === 0 || seen.has(algorithm * 256 + digestType))
			throw new ReportError('"ds" has a pair twice, or one with ' +
			    "no delegations");
		seen.add(algorithm * 256 + digestType);
		pairs.push({ algorithm, digestType, delegations });
		if (d.examples === undefined)
			continue;
		if (!Array.isArray(d.examples) || d.examples.length > MAX_NAMES ||
		    !d.examples.every((n) => typeof n === "string" &&
			NAME.test(n) && n.toLowerCase().endsWith(under)))
			throw new ReportError(`"examples" is not a list of up to ${
			    MAX_NAMES} names in the zone`);
		if (d.examples.length > 0)
			candidates.push({ algorithm, digestType, names: d.examples });
	}
	pairs.sort((a, b) => a.algorithm - b.algorithm ||
	    a.digestType - b.digestType);
	return { pairs, candidates };
}

/*
 * Why a zone was not read, or null if it was read whole. Only a zone read
 * whole can show that a pair is not in it. CZDS's files end with the SOA
 * again, as museum's and com's did in the trial, and so does a zone transfer
 * (RFC 5936), so one that does not was cut short. A registry may well count
 * its own zone file, which has one SOA, so there we go by what it could not
 * read.
 */
export function unread({ error, counts: c, source }: Report): string | null {
	if (c === null)
		return error ?? "there is no reason given";
	if (source === "registry")
		return c.unreadable === 0 ? null :
		    `it has ${plural(c.unreadable, "line")} that could not be read`;
	if (c.soas < 2 || c.lastType !== "SOA")
		return "the zone does not end with its SOA, but with a record of " +
		    `type ${c.lastType}: it has ${plural(c.soas, "SOA")} in ${
		    plural(c.records, "record")}`;
	return null;
}

const plural = (k: number, one: string): string =>
    `${k} ${one}${k === 1 ? "" : "s"}`;
