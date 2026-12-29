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
 * What is at each address. Pages about DS records are under /ds, since the
 * site may come to have other parameters of TLDs. Each has a text twin at
 * the same address with .txt, and most have .json.
 */

import { key, tldOf, load, loadWatched, proofsOf, proofsOfPair, type Data, type Pair,
    type Value } from "./data.ts";
import type { Example } from "./examples.ts";
import { decodeMessage } from "./dns/wire.ts";
import { typeName } from "./dns/constants.ts";
import { ICONS } from "./icons.ts";
import * as html from "./html.ts";
import { status } from "./status.ts";
import { proofObject, watchedObject } from "./store.ts";
import { STYLE, styleHash } from "./style.ts";
import * as text from "./text.ts";
import type { Statement } from "./statements.ts";
import { ROOT } from "./transfers.ts";
import { WATCHED_PATH, zoneName } from "./words.ts";

export interface Site {
	DB: D1Database;
	BUCKET: R2Bucket;
	// Those of statements.json, but for the tests.
	statements?: Statement[];
	// The same for the zones below TLDs that we know of.
	below?: string[];
	// And for the domains that we watch.
	examples?: Example[];
}

const everything = (site: Site, now: number, name?: string):
    Promise<Data | null> => load(site.DB, now, name, site.statements,
    site.below, site.examples);

// A proof as src/store.ts keeps it, with the DS and its signature in words.
export interface Stored {
	notice: string;
	name: string;
	// The one that has its DS records.
	zone: string;
	verdict: string;
	at: number;
	server: string;
	records: string[];
}

const policy = (style: string): string => "default-src 'none'; " +
    `img-src 'self'; manifest-src 'self'; style-src ${style}; base-uri 'none'; ` +
    "form-action 'self'; frame-ancestors 'none'";
const HEADERS = {
	"Content-Security-Policy": policy("'none'"),
	"Referrer-Policy": "no-referrer",
	"X-Content-Type-Options": "nosniff",
};

// How long a page may be kept.
export const MAX_AGE = "public, max-age=300";

const TYPES = { html: "text/html; charset=utf-8",
    txt: "text/plain; charset=utf-8", json: "application/json" };
type Form = keyof typeof TYPES;

// A TLD as a DNS label in lower case, as CZDS has them.
// The root zone is at addresses of its own, in case there is ever a TLD called
// root.
const TLD = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const BELOW = `(?:${TLD}\\.)+${TLD}`;
const PAIR = "(?:0|[1-9]\\d{0,2})-(?:0|[1-9]\\d{0,2})";
const ROUTES = {
	watched: new RegExp(`^/ds/domain/(${BELOW})/(${PAIR})$`),
	watchedObject: new RegExp(
	    `^/ds/domain/(${BELOW})/(${PAIR})/(first|latest)\\.json$`),
	zone: new RegExp(`^/ds/zone/(${BELOW})$`),
	tld: new RegExp(`^/ds/tld/(${TLD})$`),
	value: /^\/ds\/(algorithm|digest)\/(0|[1-9]\d{0,2})$/,
	pair: /^\/ds\/pair\/(0|[1-9]\d{0,2})-(0|[1-9]\d{0,2})$/,
	proof: new RegExp(`^/ds/(?:proof/(${TLD}|${BELOW})|root/proof)/` +
	    "((?:0|[1-9]\\d{0,2})-(?:0|[1-9]\\d{0,2}))$"),
	object: new RegExp(`^/ds/(?:proof/(${TLD}|${BELOW})|root/proof)/` +
	    "((?:0|[1-9]\\d{0,2})-(?:0|[1-9]\\d{0,2}))/(first|latest)\\.json$"),
};

export async function answer(request: Request, site: Site,
    now = Date.now()):
    Promise<Response> {
	if (request.method !== "GET" && request.method !== "HEAD")
		return new Response("Method Not Allowed\n", { status: 405,
		    headers: { ...HEADERS, "Allow": "GET, HEAD",
			"Content-Type": TYPES.txt } });
	const response = await get(new URL(request.url), site, now);
	if (response.headers.get("Content-Type") === TYPES.html)
		response.headers.set("Content-Security-Policy",
		    policy(`'${await styleHash()}'`));
	return request.method === "HEAD" ?
	    new Response(null, response) : response;
}

function reply(body: string, form: Form, more: Record<string, string> = {},
    status = 200): Response {
	return new Response(body, { status, headers: { ...HEADERS,
	    "Content-Type": TYPES[form],
	    "Cache-Control": MAX_AGE,
	    ...(form === "json" ? { "Access-Control-Allow-Origin": "*" } : {}),
	    ...more } });
}

const json = (v: unknown): string => JSON.stringify(v, null, 1) + "\n";

function missing(form: Form, title = "Not found",
    words = "There is no such page.", status = 404): Response {
	return reply(form === "html" ? html.notHere(title, words) :
	    form === "json" ? json({ error: words }) : `${words}\n`, form, {},
	    status);
}

const go = (to: string, status = 301): Response => new Response(null,
    { status, headers: { ...HEADERS, "Location": to } });

async function get(url: URL, site: Site, now: number): Promise<Response> {
	const day = { "Cache-Control": "public, max-age=86400" };
	if (Object.hasOwn(ICONS, url.pathname)) {
		const { type, body } = ICONS[url.pathname]!;
		return new Response(body, { headers: { ...HEADERS, ...day,
		    "Content-Type": type } });
	}
	// For pages from before 25 December 2026, which browsers may have open.
	if (url.pathname === "/style.css")
		return new Response(STYLE, { headers: { ...HEADERS,
		    "Cache-Control": "public, max-age=300",
		    "Content-Type": "text/css; charset=utf-8" } });
	if (url.pathname === "/ds/lookup")
		return lookup(url.searchParams.get("tld") ?? "");

	const object = ROUTES.object.exec(url.pathname);
	if (object !== null) {
		const found = await site.BUCKET.get(
		    `${proofObject(object[1] ?? ROOT, object[2]!)}/${object[3]}.json`);
		return found === null ? missing("json") :
		    reply(await found.text(), "json",
			{ "X-Robots-Tag": "noindex" });
	}

	const theirs = ROUTES.watchedObject.exec(url.pathname);
	if (theirs !== null) {
		const found = !(await isWatched(site, theirs[1]!, theirs[2]!)) ?
		    null : await site.BUCKET.get(`${watchedObject(theirs[1]!,
			theirs[2]!)}/${theirs[3]}.json`);
		return found === null ? missing("json") :
		    reply(await found.text(), "json",
			{ "X-Robots-Tag": "noindex" });
	}

	const m = /^(.*?)(?:\.(txt|json))?$/.exec(url.pathname)!;
	const path = m[1]!;
	const form = (m[2] ?? "html") as Form;
	// The front page's address is /, and its twins are /ds.txt and so on.
	if (url.pathname === "/ds")
		return go("/");
	if (path === "/domains")
		return go(WATCHED_PATH + (form === "html" ? "" : `.${form}`));

	if (path === "/contribute" && form !== "json")
		return reply(form === "html" ? html.contribute() :
		    text.contribute(), form);
	if (path === "/status") {
		const s = await status(site.DB, now);
		return reply(form === "html" ? html.status(s) :
		    form === "txt" ? text.status(s) :
		    json(text.statusJson(s)), form);
	}
	if (path === WATCHED_PATH) {
		const data = await everything(site, now);
		if (data === null)
			return notYet(form);
		return reply(form === "html" ? html.domains(data) :
		    form === "txt" ? text.domains(data) :
		    json(text.domainsJson(data)), form);
	}
	const watched = ROUTES.watched.exec(path);
	if (watched !== null && form !== "json")
		return oneProof(site, now, watched[1]!, watched[2]!, form, true);
	if (path === "/method" && form !== "json")
		return reply(form === "html" ? html.method() : text.method(),
		    form);
	if (url.pathname === "/" || path === "/ds") {
		const data = await everything(site, now);
		if (data === null)
			return notYet(form);
		return reply(form === "html" ? html.front(data,
		    html.viewOf(url.searchParams)) :
		    form === "txt" ? text.front(data) :
		    json(text.frontJson(data)), form);
	}
	// Its page was once here. The front page's table took its place.
	if (url.pathname === "/ds/tlds")
		return go("/?by=tld#by-tld");
	if (url.pathname === "/ds/tlds.txt") {
		const data = await everything(site, now);
		if (data === null)
			return notYet(form);
		return reply(text.everyTld(data), form);
	}
	if (path === "/ds/root")
		return oneTld(site, now, ROOT, form);
	const tld = ROUTES.tld.exec(path) ?? ROUTES.zone.exec(path);
	if (tld !== null)
		return oneTld(site, now, tld[1]!, form);
	const value = ROUTES.value.exec(path);
	if (value !== null && Number(value[2]) <= 255) {
		const data = await everything(site, now);
		if (data === null)
			return notYet(form);
		const which: Value["which"] = value[1] === "algorithm" ?
		    "algorithms" : "digests";
		const v = data.registries.value(which, Number(value[2]));
		return reply(form === "html" ? html.oneValue(data, v) :
		    form === "txt" ? text.oneValue(data, v) :
		    json(text.oneValueJson(data, v)), form);
	}
	const pair = ROUTES.pair.exec(path);
	if (pair !== null) {
		const p: Pair = { algorithm: Number(pair[1]),
		    digestType: Number(pair[2]) };
		if (p.algorithm > 255 || p.digestType > 255)
			return missing(form);
		const [data, proofs] = await Promise.all([
		    everything(site, now),
		    proofsOfPair(site.DB, p)]);
		if (data === null)
			return notYet(form);
		return reply(form === "html" ? html.onePair(data, p, proofs) :
		    form === "txt" ? text.onePair(data, p, proofs) :
		    json(text.onePairJson(data, p, proofs)), form);
	}
	const proof = ROUTES.proof.exec(path);
	if (proof !== null && form !== "json")
		return oneProof(site, now, proof[1] ?? ROOT, proof[2]!, form);
	return missing(form);
}

const notYet = (form: Form): Response => missing(form, "Nothing yet",
    "There is nothing to see yet. Try again in an hour.", 503);

async function oneTld(site: Site, now: number, name: string, form: Form):
    Promise<Response> {
	const data = await everything(site, now, name);
	if (data === null)
		return notYet(form);
	const t = data.tlds[0];
	if (t === undefined)
		return missing(form, zoneName(name), tldOf(name) !== name ?
		    "We know nothing of it. It may not be a zone in which names " +
		    "are registered." : "We know nothing of it: " +
		    "either CZDS has never offered us its zone, and we have no " +
		    "other way to read it, or there is no such TLD.");
	const proofs = await proofsOf(site.DB, name);
	return reply(form === "html" ? html.oneTld(data, t, proofs) :
	    form === "txt" ? text.oneTld(data, t, proofs) :
	    json(text.oneTldJson(data, t, proofs)), form);
}

async function oneProof(site: Site, now: number, tld: string, pair: string,
    form: Form, watched = false):
    Promise<Response> {
	const what = watched ? tld : zoneName(tld);
	const object = (watched ? watchedObject : proofObject)(tld, pair);
	const [first, latest, data] = await Promise.all([
	    ...["first", "latest"].map((which) =>
		stored(site, `${object}/${which}.json`)),
	    everything(site, now, watched ? tldOf(tld) : tld)] as const) as [Stored | null, Stored | null,
		Awaited<ReturnType<typeof load>>];
	if (data === null)
		return notYet(form);
	if (first === null || latest === null ||
	    (watched && !(await isWatched(site, tld, pair))))
		return missing(form, "No proof",
		    `${what} has no proof of that pair.`);
	const [algorithm, digestType] = pair.split("-").map(Number);
	const p: Pair = { algorithm: algorithm!, digestType: digestType! };
	if (p.algorithm > 255 || p.digestType > 255)
		return missing(form);
	return reply((form === "html" ? html : text).proof(data, tld, p, first,
	    latest, watched), form,
	    { "X-Robots-Tag": "noindex" });
}

// Whether a domain is one that we watch still, and has had a pair.
const isWatched = async (site: Site, name: string, pair: string):
    Promise<boolean> => (await loadWatched(site.DB, site.examples)).some((w) =>
	w.domain === name && w.spans.some((s) => key(s) === pair));

async function stored(site: Site, key: string): Promise<Stored | null> {
	const object = await site.BUCKET.get(key);
	if (object === null)
		return null;
	const p = JSON.parse(await object.text());
	const bytes = Uint8Array.from(atob(p.answers[0].response),
	    (c) => c.charCodeAt(0));
	// They are the authority of a referral, or an answer.
	const m = decodeMessage(bytes);
	const shown = [...m.answer, ...m.authority].filter((r) =>
	    r.type === 43 || (r.type === 46 && r.rdata.startsWith("DS ")));
	return { notice: p.notice, name: p.name, zone: p.zone ?? p.tld,
	    verdict: p.verdict,
	    at: Date.parse(p.answers[0].at), server: p.answers[0].server,
	    records: shown.map((r) =>
		`${r.name} ${r.ttl} IN ${typeName(r.type)} ${r.rdata}`) };
}

// Where the form goes: to the page of the TLD, from what someone typed. It may
// have a dot in front or behind, or be in its own script.
function lookup(typed: string): Response {
	const bare = typed.trim().replace(/^\.+|\.+$/g, "");
	let host = "";
	try {
		// The URL parser does IDNA. A name is at least a letter long,
		// and has none of the characters that would end a host.
		if (bare !== "" && !/[\s/?#@:\\[\]]/.test(bare))
			host = new URL(`https://a.${bare}/`).hostname.slice(2);
	} catch {
		// Not a name.
	}
	const tld = host.split(".").at(-1)!;
	return new RegExp(`^${TLD}$`).test(tld) ? go(`/ds/tld/${tld}`, 303) :
	    missing("html", "Not a TLD",
		"That does not look like a top-level domain.");
}
