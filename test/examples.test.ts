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

import assert from "node:assert/strict";
import { test } from "node:test";
import type { TrustAnchor } from "../src/dns/registry.ts";
import { decodeMessage } from "../src/dns/wire.ts";
import { EXAMPLES, WAYS, wrongExample, type Example } from "../src/examples.ts";
import { load } from "../src/data.ts";
import { parseRegistry } from "../src/iana.ts";
import { lookAll, Prover, RESOLVER, type Look } from "../src/proof.ts";
import { answer } from "../src/site.ts";
import { CONTRIBUTE } from "../src/words.ts";
import { status, summary } from "../src/status.ts";
import { CloudStore } from "../src/store.ts";
import { dsFor, genKey, rd, T, world, Zone, type Server } from
    "./dns/world.ts";
import { database, Fake, iana, manyTlds, MemoryBucket, report } from
    "./helpers.ts";

const ONE: Example = { domain: "one.example", how: "cdnskey",
    source: "https://one.example/why?a&b" };
const OURS: Example = { domain: "two.example", how: "registrar",
    ours: true };

test("every domain in the list is one that we can use", () => {
	for (const e of EXAMPLES)
		assert.equal(wrongExample(e), null, e.domain);
	assert.equal(new Set(EXAMPLES.map((e) => e.domain)).size, EXAMPLES.length);
	assert.equal(wrongExample(ONE), null);
	assert.equal(wrongExample(OURS), null);
	assert.equal(wrongExample({ ...ONE, source: undefined,
	    owner: { name: "A" } }), null);
	assert.equal(wrongExample({ ...ONE, how: "other", notes: "By post." }), null);
	const below = ["com.example"];
	const c = { ...ONE, domain: "a.com.example" };
	assert.equal(wrongExample(c, below), null);
	for (const [change, why] of [
	    [{ domain: "One.example" }, /not a domain name/],
	    [{ domain: "example" }, /not a domain name/],
	    [{ domain: "one.example." }, /not a domain name/],
	    [{ domain: "com.example" }, /own zone/],
	    [{ how: "toString" }, /how it got in/],
	    [{ notes: " " }, /say nothing/],
	    [{ notes: ["a"] }, /say nothing/],
	    [{ owner: { name: "A", notes: "By post" } }, /belong there: notes/],
	    [{ name: "one.example" }, /belong there: name/],
	    [{ source: undefined }, /made public/],
	    [{ owner: { name: " " } }, /no name/],
	    [{ owner: { name: "A B " } }, /odd spaces/],
	    [{ owner: { name: "A\nB" } }, /odd spaces/],
	    [{ owner: { name: "A", email: "a at b" } }, /e-mail/],
	    [{ source: "http://one.example/" }, /made public/]] as const)
		assert.match(wrongExample({ ...ONE, ...change } as Example, below)!, why);
});

test("the entry that the Contribute page shows is one that we can use", () => {
	const { parts } = CONTRIBUTE.find((c) => c.title.startsWith("4."))!;
	const { code } = parts.find((p) => typeof p !== "string") as { code: string };
	assert.equal(wrongExample(JSON.parse(code)), null);
	const words = parts.join(" ");
	assert.match(words, /pull request[^]*examples\.json/);
	for (const way of Object.keys(WAYS))
		assert.ok(words.includes(`\`${way}\``), way);
});

const SERVER = "192.0.2.1";

// The root zone, and example, with one and two signed, bare not, and a zone of
// somebody's own that has a DS record for deep.own.example.
async function dns(server: Partial<Server> = {}, options: { both?: boolean;
    wrongKey?: boolean } = {}) {
	const [rootKey, key, ownKey] = await Promise.all([13, 13, 13]
	    .map((a) => genKey(a)));
	const ds = (algorithm: number, digestType: number) =>
	    Uint8Array.from([0, 1, algorithm, digestType,
		...new Array(32).fill(7)]);
	type R = [string, number, number, Uint8Array][];
	const ns = (n: string): R[number] =>
	    [n, T.NS, 3600, rd.NS("ns.example.")];
	const has = (n: string, ...d: Uint8Array[]): R =>
	    [ns(n), ...d.map((x): R[number] => [n, T.DS, 3600, x])];
	const a: R[number] = ["ns.example.", T.A, 3600, rd.A(SERVER)];
	const zone = async (apex: string, k: typeof key, more: R) => {
		const spec = { apex, keys: [k!], records: [[apex, T.SOA, 3600,
		    rd.SOA("ns.example.", 1)], ns(apex), ...more] as R };
		return new Zone(spec).sign(spec);
	};
	const zones = await Promise.all([
		zone(".", rootKey, [a, ...has("example.", await dsFor("example.",
		    options.wrongKey ? ownKey! : key!))]),
		zone("example.", key, [a, ...has("one.example.", ds(18, 2)),
		    ...has("two.example.", ds(13, 2), ds(13, 4), ds(18, 2)),
		    ns("bare.example."),
		    ...has("own.example.", await dsFor("own.example.", ownKey!))]),
		zone("own.example.", ownKey, has("deep.own.example.", ds(18, 2)))]);
	const child = new Zone({ apex: "one.example.", records: [["one.example.",
	    T.SOA, 3600, rd.SOA("ns.example.", 1)], ns("one.example.")] });
	const { t, sent } = world({ [SERVER]: { zones: [zones[1]!,
	    ...(options.both ? [child] : [])], ...server } }, zones);
	t.tcpMany = (address, port, queries, ms) => Promise.all(queries.map(
	    (q) => t.tcp(address, port, q, ms).catch((e: Error) => e)));
	const anchors: TrustAnchor[] = [{ keyTag: rootKey!.tag, algorithm: 13,
	    digestType: 2, digest: [...(await dsFor(".", rootKey!)).slice(4)]
		.map((b) => b.toString(16).padStart(2, "0")).join(""),
	    validFrom: "2020-01-01T00:00:00+00:00" }];
	return { t, sent, anchors, prover: new Prover(t, anchors) };
}

const pairs = (l: Look) => l.pairs.map((p) => `${p.algorithm}/${p.digestType}`)
    .sort();

test("a domain's pairs are whatever the registry's server says, proved",
    async () => {
	for (const both of [false, true]) {
		const { prover } = await dns({}, { both });
		const one = await prover.look(ONE);
		assert.deepEqual(pairs(one), ["18/2"]);
		assert.equal(one.verdict, "valid");
		assert.deepEqual(one.answers.map((a) => a.question),
		    [`one.example. IN ${both ? "DS" : "SOA"}`,
		    "example. IN DNSKEY", "example. IN DS", ". IN DNSKEY"]);
		assert.equal(one.answers[0]!.server, SERVER);
	}
	const { prover } = await dns();
	assert.deepEqual(pairs(await prover.look(OURS)), ["13/2", "13/4", "18/2"]);
	// Nor is there a server that a Worker can reach.
	const far = await dns({ silent: true });
	const look = await far.prover.look(ONE);
	assert.deepEqual([pairs(look), look.answers[0]!.server], [["18/2"],
	    RESOLVER]);
});

test("no DS record is an answer, and no answer is not", async () => {
	const bare = { ...ONE, domain: "bare.example" };
	const { prover } = await dns();
	for (const domain of ["bare.example", "nobody.example"]) {
		const look = await prover.look({ ...ONE, domain });
		assert.deepEqual([look.pairs, look.answers.length], [[], 1], domain);
	}
	// A server that refuses, or that sends us back up to the root zone.
	const up = (r: Uint8Array) => {
		// The header, the question and nothing else, and not AA.
		r[2]! &= ~4;
		return r;
	};
	for (const server of [{ refuse: true }, { mangle: up }] as Partial<Server>[]) {
		const { prover } = await dns(server);
		await assert.rejects(prover.look({ ...bare,
		    domain: "nobody.example" }));
	}
	// A name below somebody's own zone, which is all that a referral says.
	await assert.rejects(prover.look({ ...bare, domain: "deep.bare.example" }));
	// The resolver's word is no good unless it validated it.
	for (const ad of [true, false]) {
		const { t, prover } = await dns({ silent: true });
		const { doh } = t;
		t.doh = async (...args) => {
			const r = await doh.call(t, ...args);
			r[3] = ad ? r[3]! | 0x20 : r[3]! & ~0x20;
			return r;
		};
		assert.equal(await prover.look(bare).then((l) => l.pairs.length,
		    () => "failed"), ad ? 0 : "failed");
	}
	const { prover: broken } = await dns({}, { wrongKey: true });
	await assert.rejects(broken.look(ONE));
});

test("a DS record in somebody's own zone says nothing of the TLD", async () => {
	const { prover } = await dns();
	const deep = await prover.look({ ...ONE, domain: "deep.own.example" })
	    .then(pairs, () => "failed");
	assert.equal(deep, "failed");
});

async function make(examples: Example[] = [ONE, OURS]) {
	const { db, d1 } = await database();
	const bucket = new MemoryBucket();
	const store = new CloudStore(d1, bucket as unknown as R2Bucket);
	for (const which of ["algorithms", "digests"] as const) {
		const parsed = parseRegistry(which, iana(which));
		const entry = parsed.entries[0]!;
		// 13, 18, 2 and 4 are to be accepted, and the rest are not.
		parsed.entries = Array.from({ length: 256 }, (_, n) => ({ ...entry,
		    from: n, to: n, mnemonic: `N${n}`, deny: (which === "digests" ?
			[2, 4] : [13, 18, 19]).includes(n) ? [] : entry.deny }));
		await store.registry(which, "x", parsed, 1);
	}
	await store.everyTld("2026-12-26", manyTlds("com", "example"));
	const site = { DB: d1, BUCKET: bucket as unknown as R2Bucket,
	    statements: [], below: [], examples };
	const ask = (path: string) => answer(new Request(
	    `https://tldparams.org${path}`), site, Date.UTC(2026, 11, 29, 13));
	return { db, d1, bucket, store, site, ask,
	    get: async (path: string) => (await ask(path)).text(),
	    data: (tld?: string) => load(d1, 0, tld, [], [], examples),
	    look: (day: number, name: string, ...list: string[]) =>
		store.looked(`2026-12-${day}`, name, { name, zone: "example",
		    verdict: "valid", pairs: list.map((p) => {
			const [algorithm, digestType] = p.split("/").map(Number);
			return { algorithm: algorithm!, digestType: digestType! };
		    }), answers: [{ question: `${name}. IN DS`, server: "192.0.2.1",
			at: Date.UTC(2026, 11, day, 8), response: RESPONSE }] }) };
}

// The response to "one.example. IN DS", with one DS.
const RESPONSE = Uint8Array.from([0, 0, 0x84, 0, 0, 1, 0, 1, 0, 0, 0, 0,
    3, ...Buffer.from("one"), 7, ...Buffer.from("example"), 0, 0, 43, 0, 1,
    0xc0, 12, 0, 43, 0, 1, 0, 0, 14, 16, 0, 6, 0, 1, 18, 2, 0xab, 0xcd]);
assert.equal(decodeMessage(RESPONSE).answer.length, 1);

test("each pair's days are kept, and one that comes back begins again",
    async () => {
	const { look, store, data } = await make();
	const spans = async () => (await data())!.watched[0]!.spans.map((s) =>
	    `${s.algorithm}/${s.digestType} ${s.first.slice(8)}-${s.last.slice(8)}`);
	await look(20, "one.example", "13/2");
	await look(20, "one.example", "13/2");
	await look(21, "one.example", "13/2", "18/2");
	// Learning nothing is no gap.
	await store.looked("2026-12-22", "one.example", "no answer");
	assert.deepEqual([(await data())!.watched[0]!.why,
	    (await data())!.watched[0]!.lastLooked], ["no answer", "2026-12-21"]);
	await look(23, "one.example", "18/2");
	assert.deepEqual(await spans(), ["13/2 20-21", "18/2 21-23"]);
	await look(24, "one.example");
	assert.equal((await data())!.watched[0]!.why, null);
	await look(25, "one.example", "13/2", "18/2");
	assert.deepEqual(await spans(), ["13/2 20-21", "18/2 21-23", "13/2 25-25",
	    "18/2 25-25"]);
	// It changes twice in a day.
	await look(26, "one.example", "18/2");
	await look(26, "one.example", "18/4");
	await look(26, "one.example", "18/2");
	assert.deepEqual((await spans()).slice(2), ["13/2 25-25", "18/2 25-26",
	    "18/4 26-26"]);
});

test("the first proof stays, and the newest is replaced", async () => {
	const { look, bucket, store } = await make();
	await look(20, "one.example", "18/2");
	await look(21, "one.example", "18/2");
	const at = (which: string) => JSON.parse(bucket.objects.get(
	    `watched/one.example/18-2/${which}.json`)!).answers[0].at;
	assert.deepEqual([at("first"), at("latest")],
	    ["2026-12-20T08:00:00.000Z", "2026-12-21T08:00:00.000Z"]);
	await store.finish("2026-12-20");
	const file = JSON.parse(bucket.objects.get("totals/2026/2026-12-20.json")!);
	assert.deepEqual(file.watched, [{ name: "one.example", algorithm: 18,
	    digest_type: 2 }]);
});

test("a pair counts as seen in the TLD, and nothing else does", async () => {
	const { look, data, store, get } = await make();
	const seen = async (tld?: string) => (await data(tld))!.sightings.map((s) =>
	    [s.tld, s.algorithm, s.digestType, s.delegations, s.watched ?? false]);
	await look(27, "one.example", "18/2");
	await look(27, "two.example", "18/2", "13/2");
	for (const tld of [undefined, "example"])
		assert.deepEqual(await seen(tld), [["example", 18, 2, 2, true],
		    ["example", 13, 2, 1, true]]);
	assert.deepEqual(await seen("com"), []);
	const json = JSON.parse(await get("/ds.json"));
	assert.equal(json.tldsRead, 0);
	assert.equal(json.tlds.find((t: any) => t.tld === "example").delegations,
	    null);
	assert.deepEqual(json.pairs.map((p: any) => p.tlds), [1, 1]);
	// What the zone has comes first.
	await store.readings("2026-12-27", [report("example", { pairs: "18/2=9" },
	    "axfr")]);
	assert.deepEqual(await seen("example"), [["example", 18, 2, 9, false],
	    ["example", 13, 2, 1, true]]);
	assert.deepEqual((await data("example"))!.byZone.length, 1);
	assert.deepEqual((await data("example"))!.seenInWatched.map((s) =>
	    s.algorithm), [13]);
	// So does what a zone below it has.
	await store.readings("2026-12-27", [report("com.example",
	    { pairs: "13/2=5" }, "axfr")]);
	assert.deepEqual(await seen("example"), [["example", 13, 2, 5, false],
	    ["example", 18, 2, 9, false]]);
});

test("the front page has a diamond, and a dot where the zone has it",
    async () => {
	const { look, store, get } = await make();
	await store.readings("2026-12-27", [report("com", { pairs: "13/2=9" })]);
	const row = async (path = "/?by=tld") => (await get(path)).split("<tr")
	    .find((r) => r.includes(">example<")) ?? "";
	// The box is there once we watch anything, and finds what has shown us
	// something.
	assert.match(await get("/"), /value="domain" checked>A domain that we watch/);
	assert.equal(await row("/?info=domain"), "");
	await look(27, "one.example", "18/2");
	assert.match(await row(), /<em>seen in a domain that we watch<\/em>/);
	assert.doesNotMatch(await row(), /<i>seen/);
	assert.match(await row(), /<span class="gap"/);
	assert.doesNotMatch(await row(), /<b>not observed/);
	assert.notEqual(await row("/?info=domain"), "");
	assert.equal(await row("/?info=none&info=zone"), "");
	await store.readings("2026-12-27", [report("example", { pairs: "18/2=9" },
	    "axfr")]);
	assert.match(await row(), /<i>seen/);
	assert.doesNotMatch(await row(), /<em>/);
	// With none to watch, it says nothing of them.
	const none = await make([]);
	await none.store.readings("2026-12-27", [report("com")]);
	const page = await none.get("/");
	assert.doesNotMatch(page, /that we watch|that\s+we watch/);
	assert.match(page, /<input type="hidden" name="info" value="domain">/);
});

test("the TLD's page names the domain, how it got in and its proof",
    async () => {
	const { look, get, ask } = await make();
	await look(27, "one.example", "18/2");
	const page = await get("/ds/tld/example");
	assert.match(page, /1 algorithm and 1 digest type seen, in a domain that we watch\./);
	assert.match(page, /<h2>Seen in one domain that we watch<\/h2>/);
	assert.match(page, />one\.example<\/a><small>Through CDNSKEY, so the registry chose/);
	assert.match(page, /class="cell s6" href="\/ds\/domain\/one\.example\/18-2"[^>]*>Seen<small>1 domain</);
	assert.match(page, /Do you run \.example/);
	assert.match(page, /may not be used for marketing/);
	const text = await get("/ds/tld/example.txt");
	assert.match(text, /^one\.example +18 +N18 +2 +N2 +2026-12-27 +2026-12-27 +https:\/\/tldparams\.org\/ds\/domain\/one\.example\/18-2\.txt$/m);
	assert.doesNotMatch(text, /Nothing observed|ds\/proof/);
	const json = JSON.parse(await get("/ds/tld/example.json"));
	assert.equal(json.watched.domains[0].pairs[0].proof.url,
	    "https://tldparams.org/ds/domain/one.example/18-2/latest.json");
	assert.equal(json.pairs[0].proof.url,
	    json.watched.domains[0].pairs[0].proof.url);
	assert.match(await get("/ds/pair/18-2"), /Seen in 1 of[^]*>1 domain that we watch<\/td><td><a href="\/ds\/domain\/one\.example\/18-2">/);
	assert.match(await get("/ds/pair/18-2.txt"), /^example +watched /m);

	for (const path of ["", ".txt", "/first.json", "/latest.json"]) {
		const r = await ask(`/ds/domain/one.example/18-2${path}`);
		assert.equal(r.status, 200, path);
		assert.equal(r.headers.get("X-Robots-Tag"), "noindex");
		assert.match(await r.text(), /This names a domain that we watch/);
	}
	const proof = await get("/ds/domain/one.example/18-2");
	assert.match(proof, /The TLD&#39;s own server at 192\.0\.2\.1 said that one\.example has/);
	assert.match(proof, /one\.example\. 3600 IN DS 1 18 2 ABCD/);
	for (const path of ["one.example/13-2", "two.example/18-2",
	    "one.example/18-2.json", "example/18-2"])
		assert.equal((await ask(`/ds/domain/${path}`)).status, 404, path);
});

test("an owner is named only if they want it, their address never, " +
    "and notes are in the JSON alone",
    async () => {
	const PATHS = ["/ds/domains", "/ds/tld/example", "/ds/pair/18-2", "/ds",
	    "/status"].flatMap((p) => [p === "/ds" ? "/" : p, `${p}.txt`,
	    `${p}.json`]).concat("/ds/domain/one.example/18-2",
	    "/ds/domain/one.example/18-2/first.json",
	    "/ds/domain/one.example/18-2/latest.json");
	for (const credit of [undefined, false, true]) {
		const { look, ask, get } = await make([{ ...ONE, source: undefined,
		    owner: { name: "Some <One>", email: "who@one.example",
		    credit }, how: "other", notes: "By post" }]);
		await look(27, "one.example", "18/2");
		for (const path of PATHS) {
			const r = await ask(path);
			assert.equal(r.status, 200, path);
			const page = await r.text();
			assert.doesNotMatch(page, /who@|"owner"/, path);
			if (!["/ds.json", "/ds/domains.json",
			    "/ds/tld/example.json"].includes(path))
				assert.doesNotMatch(page, /By post|"notes"/, path);
			if (!credit)
				assert.doesNotMatch(page, /Some/, path);
		}
		const { domains } = JSON.parse(await get("/ds/domains.json"));
		const { watched } = JSON.parse(await get("/ds/tld/example.json"));
		for (const d of [domains[0], watched.domains[0]])
			assert.deepEqual([d.credit, d.notes],
			    [credit ? "Some <One>" : null, "By post"]);
		if (credit) {
			assert.match(await get("/ds/domains"),
			    /Thanks to Some &#60;One&#62;\.<\/small>/);
			assert.match(await get("/ds/domains.txt"),
			    /In some other way\. Thanks to Some <One>\./);
		}
	}
});

test("every page leads to the domains, and the JSON of everything has them",
    async () => {
	const { look, get, ask } = await make();
	await look(27, "one.example", "18/2");
	for (const path of ["/", "/method", "/ds/tld/example", "/contribute",
	    "/status", "/ds/domains", "/ds/pair/18-2", "/ds/domain/one.example/18-2"])
		assert.match(await get(path),
		    /<footer>\n.*<a href="\/ds\/domains">Domains<\/a>.*>Contribute</,
		    path);
	const all = JSON.parse(await get("/ds.json"));
	const { domains, terms } = JSON.parse(await get("/ds/domains.json"));
	assert.equal(domains.length, 2);
	assert.equal(domains[0].notes, null);
	assert.deepEqual(all.watched, { terms, domains });
	for (const form of ["", ".txt", ".json"])
		assert.equal((await ask(`/domains${form}`)).headers.get("Location"),
		    `/ds/domains${form}`);
	assert.equal((await ask("/domains.htm")).status, 404);
	assert.equal(JSON.parse(await (await make([])).get("/ds.json")).watched,
	    undefined);
});

test("a domain taken out of the list is not shown again", async () => {
	const { look, ask, site, get, d1 } = await make();
	await look(27, "one.example", "18/2");
	site.examples = [];
	for (const path of ["", ".txt", "/latest.json"])
		assert.equal((await ask(`/ds/domain/one.example/18-2${path}`)).status,
		    404);
	for (const path of ["/ds/tld/example", "/ds/domains", "/ds/domains.txt",
	    "/ds/domains.json", "/ds.json", "/ds/pair/18-2"])
		assert.doesNotMatch(await get(path), /one\.example/, path);
	assert.doesNotMatch(await get("/"), /<em>/);
	assert.deepEqual((await status(d1, 0, [], [], [])).parts, []);
});

test("the page of domains has a bar for each time, side by side if they meet",
    async () => {
	const { look, get } = await make();
	await look(1 + 9, "one.example", "13/2");
	await look(12, "one.example", "13/2", "18/2");
	await look(13, "one.example", "18/2");
	await look(16, "one.example", "5/1");
	const page = await get("/ds/domains");
	const bars = [...page.matchAll(
	    /<rect class="(\w+)" x="([\d.]+)%" y="(\d+)" width="([\d.]+)%"/g)]
	    .map((m) => m.slice(1).join(" "));
	// Four weeks, to 16 December, which is 27 days after 19 November.
	assert.deepEqual(bars, ["usual 75.00 1 10.71", "pq18 82.14 31 7.14",
	    "no 96.43 1 3.57"]);
	// One that begins the day after another ends goes on beside it.
	await look(17, "one.example", "18/4");
	assert.match(await get("/ds/domains"), /<rect class="pq18" x="96\.43%" y="1"/);
	assert.match(page, /<span>19 November 2026<\/span><span>16 December 2026</);
	assert.match(page, /<a href="https:\/\/one\.example\/why\?a&#38;b">one\.example/);
	assert.match(page, /two\.example <span class="ours">ours<\/span>[^]*Not looked up yet/);
	assert.doesNotMatch(page, /style="/);
	assert.match(page, />13\/2<\/text>/);
	assert.doesNotMatch(page, />5\/1<\/text>/);
	assert.match(await get("/ds/domains.txt"), /^two\.example \(ours\)$/m);
	assert.equal(JSON.parse(await get("/ds/domains.json")).domains.length, 2);
	assert.match(await (await make([])).get("/ds/domains"), /none yet/);
});

test("each is looked up once a day, ours each hour, and a failure is retried",
    async () => {
	const fake = new Fake();
	const { t } = await dns();
	fake.dns = t;
	fake.examples = [ONE, OURS];
	const names = () => fake.looks.splice(0).map((l) => l.name);
	// The anchor is not the root zone's, so nothing validates.
	await fake.hour();
	assert.deepEqual(fake.looks.map((l) => typeof l.look), ["string", "string"]);
	assert.deepEqual(names(), ["one.example", "two.example"]);
	// The run goes on all the same.
	assert.equal(fake.started.length, 1);
	fake.later(1);
	await fake.hour();
	assert.deepEqual(names(), ["one.example", "two.example"]);
	fake.state!.watched = { day: "2026-12-26", names: ["one.example",
	    "two.example"] };
	fake.later(1);
	await fake.hour();
	assert.deepEqual(names(), ["two.example"]);
	fake.later(23);
	await fake.hour();
	assert.deepEqual(names(), ["one.example", "two.example"]);
	// One that has none is a success, though nothing has to validate.
	fake.examples = [{ ...ONE, domain: "bare.example" }];
	fake.later(1);
	await fake.hour();
	assert.deepEqual(fake.state!.watched!.names, ["bare.example"]);
	fake.broken = true;
	fake.examples = [ONE];
	fake.later(1);
	await fake.hour().catch(() => {});
	assert.equal(fake.said("could not look up the domains that we watch").length,
	    1);
});

test("what is found is stored, and what fails says why", async () => {
	const { t, anchors } = await dns();
	const { store, data } = await make([ONE, { ...ONE, domain: "deep.own.example" }]);
	const logs: unknown[] = [];
	const done = await lookAll(t, store, "2026-12-27", [ONE, { ...ONE,
	    domain: "deep.own.example" }], (m, d) => logs.push([m, d?.name]), anchors);
	assert.deepEqual(done, ["one.example"]);
	assert.deepEqual(logs, [["could not look up a domain that we watch",
	    "deep.own.example"]]);
	const [one, deep] = (await data())!.watched;
	assert.deepEqual(one!.spans.map((s) => [s.algorithm, s.verdict]),
	    [[18, "valid"]]);
	assert.equal(deep!.lastLooked, null);
	assert.notEqual(deep!.why, null);
});

test("the status says if one was not looked up", async () => {
	const { look, d1, store, get } = await make();
	const now = Date.UTC(2026, 11, 28, 13);
	await look(28, "one.example", "18/2");
	await store.looked("2026-12-28", "two.example", "no answer");
	const s = await status(d1, now, [], [], [ONE, OURS]);
	assert.deepEqual(s.parts, [{ source: "watched", expected: 2, collected: 1 }]);
	assert.deepEqual(s.problems.filter((p) => p.watched).map((p) => [p.zone,
	    p.detail]), [["two.example", "On 28 December 2026: no answer."]]);
	assert.match(summary(s), /^All 0 zones/);
	await get("/status");
});
