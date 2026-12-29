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
 * Whether we get data for every zone that we should: those that CZDS offers
 * or once gave us, those that we transfer, and those that registries report
 * on. It is worked out from what was last read, whenever someone asks, so it
 * needs no reason for a zone to stop, and holds if nothing of ours has run.
 */

import { loadWatched } from "./data.ts";
import { EXAMPLES, type Example } from "./examples.ts";
import { dayOf } from "./offers.ts";
import type { Source } from "./report.ts";
import { REPORTERS, type Reporter } from "./reporters.ts";
import { TRANSFERS, type Transfer } from "./transfers.ts";
import { atTime, count, inWords } from "./words.ts";

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
// A day's run starts at 07:17 UTC and takes about an hour. It is given until
// noon, so that a zone is not missing just because its turn has not come.
const RUN_DONE = 12 * HOUR;

export interface Problem {
	// The zone, or a domain that we watch, or null for all those of CZDS.
	zone: string | null;
	watched?: true;
	// The last day on which it worked, or null if it never has.
	worked: string | null;
	// What more we know, in a sentence.
	detail: string;
}

export interface Part {
	source: Source | "watched";
	expected: number;
	collected: number;
}

export interface Status {
	parts: Part[];
	// The newest first.
	problems: Problem[];
	// When CZDS last gave us its list of zones.
	askedAt: number | null;
}

interface Row {
	zone: string;
	read: string | null;
	tried: string | null;
	why: string | null;
	offered: string | null;
	// The first day on which it was offered or tried.
	since: string | null;
	// Whether IANA's newest list has it: null if it was never in one.
	there: number | null;
}

export async function status(db: D1Database, now: number,
    reporters: Reporter[] = REPORTERS, transfers: Transfer[] = TRANSFERS,
    examples: Example[] = EXAMPLES): Promise<Status> {
	const [zones, days] = await db.batch<any>([
		db.prepare(`
			SELECT z.tld AS zone, t.last_read AS read,
			    t.last_tried AS tried, t.why,
			    max(o.last) AS offered,
			    coalesce(min(o.first), (SELECT min(day)
				FROM readings WHERE tld = z.tld)) AS since,
			    r.last = (SELECT max(last) FROM root_tlds) AS there
			FROM (SELECT tld FROM offers UNION
			    SELECT tld FROM tlds) AS z
			LEFT JOIN tlds AS t ON t.tld = z.tld
			LEFT JOIN offers AS o ON o.tld = z.tld
			LEFT JOIN root_tlds AS r ON r.tld = z.tld
			GROUP BY z.tld`),
		db.prepare("SELECT day, asked_at AS at FROM days " +
		    "ORDER BY day DESC LIMIT 1"),
	]);
	const rows = new Map<string, Row>(
	    (zones!.results as Row[]).map((r) => [r.zone, r]));
	const asked: { day: string; at: number } | undefined =
	    days!.results[0];

	const reported = new Set(reporters.flatMap((r) => r.zones));
	const transferred = new Set(transfers.map((t) => t.zone));
	for (const zone of [...reported, ...transferred])
		if (!rows.has(zone))
			rows.set(zone, { zone, read: null, tried: null,
			    why: null, offered: null, since: null,
			    there: null });

	// The last day whose run is over. A registry reports when it likes.
	const due = dayOf(now - RUN_DONE);
	const yesterday = dayOf(now - DAY);
	const silent = asked === undefined || asked.day < due;

	const parts: Record<Part["source"], Part> = {
	    czds: { source: "czds", expected: 0, collected: 0 },
	    axfr: { source: "axfr", expected: 0, collected: 0 },
	    registry: { source: "registry", expected: 0, collected: 0 },
	    watched: { source: "watched", expected: 0, collected: 0 } };
	const problems: (Problem & { since: string })[] = [];
	for (const r of rows.values()) {
		const source = reported.has(r.zone) ? "registry" :
		    r.offered !== null && r.offered === asked?.day ? "czds" :
		    transferred.has(r.zone) ? "axfr" : "czds";
		const left = source === "czds" && r.offered !== asked?.day;
		// A TLD that is gone is not broken, and nor is one that CZDS
		// stopped offering before we ever read it, or that is no longer
		// in our own lists.
		if (r.there === 0 || (left && (r.read === null ||
		    r.offered === null)))
			continue;
		const part = parts[source];
		part.expected++;
		const failed = r.tried !== null && (r.read === null ||
		    r.tried > r.read);
		if (!failed && !left && r.read !== null &&
		    r.read >= (source === "registry" ? yesterday : due)) {
			part.collected++;
			continue;
		}
		if (source === "czds" && silent)
			continue;	// one line for them all, below
		problems.push({ zone: r.zone, worked: r.read,
		    since: r.read ?? r.since ?? "",
		    detail: left ?
			`CZDS last offered it to us on ${inWords(r.offered!)}.` :
			detail(r, source, failed) });
	}
	for (const w of await loadWatched(db, examples)) {
		parts.watched.expected++;
		if (w.lastLooked !== null && w.lastLooked >= due) {
			parts.watched.collected++;
			continue;
		}
		problems.push({ zone: w.domain, watched: true, worked: w.lastLooked,
		    since: w.lastLooked ?? w.lastTried ?? "",
		    detail: w.lastTried === null ? "We have not tried it yet." :
			w.why === null ? "We have not tried it since." :
			`On ${inWords(w.lastTried)}: ${w.why}.` });
	}
	if (silent)
		problems.push({ zone: null, worked: asked?.day ?? null,
		    since: asked?.day ?? "", detail: asked === undefined ?
			"It has never given us its list of zones." :
			"It has not given us its list of zones since, so none " +
			"of them can be read." });

	const by = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;
	problems.sort((a, b) => by(b.since, a.since) ||
	    by(a.zone ?? "", b.zone ?? ""));
	return { parts: Object.values(parts).filter((p) => p.expected > 0),
	    problems: problems.map(({ since: _, ...p }) => p),
	    askedAt: asked?.at ?? null };
}

function detail(r: Row, source: Source, failed: boolean): string {
	// What a registry's own machine says is for the registry.
	if (failed && source === "registry")
		return `Its registry could not count it on ${inWords(r.tried!)}.`;
	if (failed)
		return `On ${inWords(r.tried!)}: ${r.why}.`;
	if (source === "registry")
		return r.tried === null ? "Its registry has not sent a report yet." :
		    "Its registry has sent no report since.";
	return r.tried === null ? "We have not tried it yet." :
	    "We have not tried it since.";
}

const FROM: Record<Part["source"], string> = { watched: "Domains that we watch",
    czds: "From CZDS",
    axfr: "By zone transfer", registry: "Reported by registries" };

export const partName = (p: Part): string => FROM[p.source];
export const problemName = (p: Problem, name: (zone: string) => string):
    string => p.zone === null ? "CZDS" : p.watched ? p.zone : name(p.zone);

// The numbers in a sentence.
export function summary({ parts }: Status): string {
	const sum = (k: "expected" | "collected") =>
	    parts.reduce((n, p) => n + (p.source === "watched" ? 0 : p[k]), 0);
	const [got, of] = [sum("collected"), sum("expected")];
	return got === of ? `All ${count(of)} zones were collected as expected ` +
	    "in the last day." : `${count(got)} of ${count(of)} zones were ` +
	    "collected as expected in the last day.";
}

export const lastList = ({ askedAt }: Status): string => askedAt === null ? "" :
    `CZDS last gave us its list of zones on ${atTime(askedAt)}.`;
