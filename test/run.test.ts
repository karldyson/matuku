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
import { AUTHENTICATE, LINKS } from "../src/czds.ts";
import { REGISTRIES, TLD_LIST } from "../src/iana.ts";
import { belowVariable } from "../src/below.ts";
import { hour as runHour, MAX_VARIABLE, variables } from "../src/run.ts";
import { hashOf } from "../src/reporters.ts";
import { failed, Fake, link, PASSWORD, posted, TOKEN } from "./helpers.ts";

const ALL = ["com", "museum", "org"].map((z) => posted(z));

// What a Container was started with, but for the token, which is new each time.
const but = ({ REPORT_TOKEN, ...env }: Record<string, string>) => {
	assert.match(REPORT_TOKEN!, /^[\w-]{43}$/);
	return env;
};

test("each day every zone offered is read, and stored as it goes",
    async () => {
	const fake = new Fake();
	await fake.hour();
	assert.deepEqual(fake.started.map(but), [{ TOKEN, ZONES_0:
	    ["com", "museum", "org"].map((z) => `${z}=${link(z)}`)
		.join(" "), BELOW: belowVariable() }]);
	assert.deepEqual(fake.offers.map((o) => [o.day,
	    Object.keys(o.offers.zones)]),
	    [["2026-12-26", ["com", "museum", "org"]]]);

	assert.deepEqual(await fake.posts(ALL[0]!), [200]);
	assert.deepEqual(fake.readings.map((r) => [r.day, r.report.zone,
	    r.report.source]), [["2026-12-26", "com", "czds"]]);
	await fake.minute();
	await fake.minute();
	assert.deepEqual(fake.finished, []);
	assert.equal(fake.stops, 0);

	// Every zone has been reported on, but the Container has not stopped.
	await fake.posts(ALL[1]!, ALL[2]!);
	await fake.minute();
	assert.notEqual(fake.state!.run, null);
	fake.running = false;
	await fake.minute();
	assert.deepEqual(fake.readings.map((r) => r.report.zone),
	    ["com", "museum", "org"]);
	assert.equal(fake.readings[1]!.report.counts!.pairs.length, 2);
	assert.deepEqual(fake.finished, ["2026-12-26"]);
	assert.deepEqual(fake.said("finished").map((l) => [l.read, l.unread]),
	    [[3, 0]]);
	assert.equal(fake.said("the Container stopped early").length, 0);
	assert.equal(fake.stops, 0);
	assert.equal(fake.state!.run, null);

	// The alarm goes off once more, then no more; and the day is done.
	await fake.minute();
	assert.equal(fake.alarm, null);
	fake.later(1);
	await fake.hour();
	assert.equal(fake.started.length, 1);

	fake.later(23);
	await fake.hour();
	assert.equal(fake.started.length, 2);
	assert.equal(fake.offers.length, 2);
});

test("zones to transfer are read after CZDS's, if their secrets are there",
    async () => {
	const fake = new Fake();
	const t = { servers: ["192.0.2.1"], offered: "https://example.org/",
	    by: "Someone" };
	const key = { name: "k", algorithm: "hmac-sha256" };
	fake.transfers = [{ ...t, zone: "." }, { ...t, zone: "com" },
	    { ...t, zone: "ch", key: { ...key, secret: "TSIG_CH" } },
	    { ...t, zone: "li", key: { ...key, secret: "TSIG_LI" } },
	    { ...t, zone: "co.uk" }];
	fake.secrets = { TSIG_CH: "c2VjcmV0" };
	await fake.hour();
	// CZDS has com, so that is not transferred too.
	assert.equal(fake.started[0]!.TRANSFERS,
	    ".|192.0.2.1| ch|192.0.2.1|hmac-sha256:k:c2VjcmV0");
	assert.deepEqual(fake.said("some transfers wait for their secrets")
	    .map((l) => l.secrets), [["TSIG_LI"]]);
	assert.equal(fake.said("some transfers are not ones that we can use")
	    .length, 1);
	assert.doesNotMatch(JSON.stringify([fake.logs, fake.state]), /c2Vjcm/);
	assert.deepEqual(Object.keys(fake.offers[0]!.offers.zones),
	    ["com", "museum", "org"]);
	await fake.run(...ALL, posted("."), posted("ch"));
	assert.deepEqual(fake.readings.map((r) => [r.report.zone,
	    r.report.source]), [["com", "czds"], ["museum", "czds"],
	    ["org", "czds"], [".", "axfr"], ["ch", "axfr"]]);
});

test("a zone to transfer that is new is read the same day, once",
    async () => {
	const fake = new Fake();
	const t = { servers: ["192.0.2.1"], offered: "https://example.org/",
	    by: "Someone" };
	const ch = { ...t, zone: "ch", key: { name: "k",
	    algorithm: "hmac-sha256", secret: "TSIG_CH" } };
	fake.transfers = [{ ...t, zone: "se" }, ch];
	const hour = async (...reports: string[]) => {
		fake.later(1);
		await fake.hour();
		await fake.run(...reports);
		await fake.minute();
	};
	await fake.hour();
	await fake.run(...ALL, posted("se"));
	await fake.minute();
	await hour();
	assert.equal(fake.started.length, 1);

	// CZDS offers com, so that is not to be transferred.
	fake.transfers.push({ ...t, zone: "." }, { ...t, zone: "com" });
	await hour(posted("."));
	assert.deepEqual(but(fake.started[1]!), { TRANSFERS: ".|192.0.2.1|",
	    BELOW: belowVariable() });
	// Each hour says that ch still waits.
	assert.equal(fake.said("some transfers wait for their secrets").length,
	    3);
	fake.secrets = { TSIG_CH: "c2VjcmV0" };
	await hour(failed("ch"));
	assert.deepEqual(but(fake.started[2]!),
	    { TRANSFERS: "ch|192.0.2.1|hmac-sha256:k:c2VjcmV0",
	    BELOW: belowVariable() });
	await hour();
	assert.equal(fake.started.length, 3);
	assert.deepEqual(fake.readings.map((r) => [r.day, r.report.zone]),
	    ["com", "museum", "org", "se", ".", "ch"]
	    .map((z) => ["2026-12-26", z]));
	assert.equal(fake.finished.length, 3);

	// The next day they are all read in the one run.
	fake.later(24);
	await fake.hour();
	assert.equal(fake.started.length, 4);
	assert.equal(fake.started[3]!.TRANSFERS!.split(" ").length, 3);
});

test("nothing is transferred on a day without a check-in", async () => {
	const fake = new Fake();
	fake.transfers = [{ zone: "se", servers: ["192.0.2.1"],
	    offered: "https://example.org/", by: "Someone" }];
	fake.status = { [AUTHENTICATE]: 500 };
	for (let i = 0; i < 5; i++, fake.later(1))
		await fake.hour();
	assert.equal(fake.started.length, 0);
});

test("no variable is too long for Cloudflare", () => {
	const items = Array.from({ length: 1100 }, (_, i) => {
		const zone = `xn--${String(i).padStart(20, "a")}`;
		return [zone, link(zone)] as [string, string];
	});
	const env = variables(items);
	const names = Object.keys(env);
	assert.deepEqual(names, names.map((_, i) => `ZONES_${i}`));
	assert.equal(names.length > 5, true);
	for (const v of Object.values(env))
		assert.equal(v.length <= MAX_VARIABLE, true);
	assert.deepEqual(Object.values(env).join(" ").split(" "),
	    items.map(([zone, url]) => `${zone}=${url}`));
	assert.deepEqual(variables([]), {});
});

test("each day begins with a new token and the list, once", async () => {
	const fake = new Fake();
	await fake.hour();
	await fake.run(...ALL);
	fake.later(1);
	await fake.hour();
	assert.deepEqual(fake.asked.map((a) => a.url), [AUTHENTICATE, LINKS]);
	fake.later(23);
	await fake.hour();
	assert.deepEqual(fake.asked.map((a) => a.url),
	    [AUTHENTICATE, LINKS, AUTHENTICATE, LINKS]);
});

test("zones that come and go are logged, but not the first list",
    async () => {
	const fake = new Fake();
	await fake.hour();
	await fake.run(...ALL);
	assert.deepEqual(fake.logs[0], { message: "checked in", offered: 3 });
	fake.offered = ["com", "museum", "nl"];
	fake.later(24);
	await fake.hour();
	assert.deepEqual(fake.said("checked in")[1], { message: "checked in",
	    offered: 3, arrived: ["nl"], left: ["org"] });
	assert.match(fake.started[1]!.ZONES_0!, / nl=/);
});

test("IANA's list of TLDs is fetched once a day", async () => {
	const fake = new Fake();
	fake.status[TLD_LIST] = 503;
	await fake.hour();
	assert.equal(fake.said("could not get IANA's list of TLDs").length, 1);
	// It does not hold up the zones.
	assert.equal(fake.started.length, 1);
	fake.status = {};
	fake.running = false;
	fake.state!.run = null;
	for (const hours of [1, 1, 24]) {
		fake.later(hours);
		await fake.hour();
		fake.running = false;
		fake.state!.run = null;
	}
	assert.deepEqual(fake.lists.map((l) => [l.day, l.tlds.length,
	    l.tlds[1]]), [["2026-12-26", 1002, "nl"], ["2026-12-27", 1002,
	    "nl"]]);
});

test("IANA's registries are fetched once a day", async () => {
	const fake = new Fake();
	fake.password = undefined;
	fake.status[REGISTRIES.digests.url] = 503;
	await fake.hour();
	assert.deepEqual(fake.registries, ["algorithms"]);
	assert.equal(fake.said("could not get IANA's registries").length, 1);
	fake.status = {};
	fake.later(1);
	await fake.hour();
	assert.deepEqual(fake.registries,
	    ["algorithms", "algorithms", "digests"]);
	fake.later(1);
	await fake.hour();
	assert.equal(fake.ianaAsked, 4);
	fake.later(24);
	await fake.hour();
	assert.equal(fake.ianaAsked, 6);
});

test("IANA out of reach does not hold up the zones", async () => {
	const fake = new Fake();
	fake.status[REGISTRIES.algorithms.url] = 503;
	await fake.hour();
	assert.equal(fake.started.length, 1);
});

test("nothing is asked of CZDS without the secrets", async () => {
	const fake = new Fake();
	fake.password = undefined;
	await fake.hour();
	assert.equal(fake.asked.length, 0);
	assert.equal(fake.logs.length, 1);
	// Once they are there, the next hour goes ahead.
	fake.password = PASSWORD;
	fake.later(1);
	await fake.hour();
	assert.equal(fake.started.length, 1);
});

test("a check-in that fails is tried three times a day", async () => {
	for (const url of [AUTHENTICATE, LINKS]) {
		const fake = new Fake();
		fake.status[url] = 401;
		for (let i = 0; i < 6; i++) {
			await fake.hour();
			fake.later(1);
		}
		assert.equal(fake.said("check-in failed").length, 3);
		assert.equal(fake.asked.filter(
		    (a) => a.url === AUTHENTICATE).length, 3);
		assert.equal(fake.started.length, 0);
		assert.equal(fake.state!.offers.asked, null);
		fake.status = {};
		fake.later(24);
		await fake.hour();
		assert.equal(fake.started.length, 1);
	}
});

test("a zone not read whole is stored as such, and waits for the next",
    async () => {
	for (const body of [failed("com"), posted("com", { soas: 1,
	    last_type: "NS" })]) {
		const fake = new Fake();
		fake.offered = ["com"];
		await fake.hour();
		// It is taken in all the same.
		assert.deepEqual(await fake.posts(body), [200]);
		assert.equal(fake.readings.length, 1);
		assert.deepEqual(fake.said("could not read a zone")
		    .map((l) => l.zone), ["com"]);
		await fake.run();
		assert.deepEqual(fake.said("finished").map((l) =>
		    [l.read, l.unread]), [[0, 1]]);
		fake.later(1);
		await fake.hour();
		assert.equal(fake.started.length, 1);
		fake.later(23);
		await fake.hour();
		assert.equal(fake.started.length, 2);
	}
});

test("the Container is stopped after eight hours", async () => {
	const fake = new Fake();
	await fake.hour();
	await fake.posts(ALL[0]!, ALL[1]!);
	fake.later(8);
	await fake.minute();
	assert.equal(fake.stops, 1);
	assert.equal(fake.state!.run, null);
	assert.deepEqual(fake.finished, ["2026-12-26"]);
	assert.deepEqual(fake.said("stopped the Container: out of time")
	    .map((l) => l.first), [["org"]]);
	// The run is over, and so its token is no use.
	assert.deepEqual(await fake.posts(ALL[2]!), [403]);
	assert.equal(fake.readings.length, 2);
});

test("a report the store would not take is asked for again", async () => {
	const fake = new Fake();
	await fake.hour();
	fake.broken = true;
	assert.deepEqual(await fake.posts(ALL[0]!), [503]);
	assert.deepEqual(fake.state!.run!.reported, []);
	fake.broken = false;
	assert.deepEqual(await fake.posts(...ALL), [200, 200, 200]);
	await fake.run();
	assert.equal(fake.readings.length, 3);
	assert.equal(fake.said("finished")[0]!.read, 3);
});

test("the last report on a zone is the one that counts", async () => {
	const fake = new Fake();
	fake.offered = ["com"];
	await fake.hour();
	await fake.run(failed("com"), posted("com"));
	assert.deepEqual(fake.said("finished").map((l) => [l.read, l.unread]),
	    [[1, 0]]);
});

test("reports that arrive while another is stored are all counted",
    async () => {
	const fake = new Fake();
	await fake.hour();
	await Promise.all(ALL.map((body) => fake.posts(body)));
	assert.deepEqual([...fake.state!.run!.reported].sort(),
	    ["com", "museum", "org"]);
});

test("the names in a report are looked up a minute later, and kept nowhere",
    async () => {
	const fake = new Fake();
	fake.offered = ["com"];
	await fake.hour();
	const names = posted("com", { ds: [{ algorithm: 13, digest_type: 2,
	    delegations: 1, examples: ["secret.com."] }] });
	await fake.posts(names, posted("com"));
	assert.equal(fake.unproved.length, 1);
	// Until after the next minute(), however quiet it is.
	assert.ok(fake.stays > fake.alarm!);
	assert.doesNotMatch(JSON.stringify([fake.state, fake.logs]), /secret/);
	const asked: string[][] = [];
	const world = fake.world();
	world.dns = { now: () => fake.time } as typeof world.dns;
	world.store.proven = async (tlds) => {
		asked.push(tlds);
		throw new Error("the store is broken");
	};
	const { minute } = await import("../src/run.ts");
	await minute(world);
	assert.deepEqual(asked, [["com"]]);
	assert.equal(fake.unproved.length, 0);
	assert.equal(fake.said("could not prove anything").length, 1);
});

test("a registry reports with a token of its own, on its own zones",
    async () => {
	const fake = new Fake();
	const token = "r".repeat(43);
	fake.reporters = [{ by: "Someone", zones: ["example", "com.example"],
	    sha256: await hashOf(token) }];
	const answer = async (body: string, t = token) =>
	    (await fake.post(t, body)).status;
	assert.equal(await answer(posted("example", { soas: 1 })), 200);
	assert.equal(await answer(posted("com.example")), 200);
	assert.deepEqual(fake.readings.map((r) => [r.day, r.report.zone,
	    r.report.source]), [["2026-12-26", "example", "registry"],
	    ["2026-12-26", "com.example", "registry"]]);
	assert.equal(await answer(posted("com")), 403);
	assert.equal(await answer(posted("example"), "x".repeat(43)), 403);
	assert.equal(await answer("nonsense"), 400);
	assert.equal(fake.readings.length, 2);

	// The day's file is written, or written again, by the next hour.
	await fake.hour();
	assert.deepEqual(fake.finished, ["2026-12-26"]);
	// Neither token does for the other's zones.
	assert.equal(await answer(posted("com")), 403);
	assert.deepEqual(await fake.posts(posted("example")), [403]);

	// One that failed is taken in, and says why.
	assert.match((await fake.post(token, posted("example",
	    { unreadable: 2 }))).words, /unread: it has 2 lines/);
	assert.equal(await answer(failed("example")), 200);
	assert.deepEqual(fake.said("a registry reported").map((l) => l.why),
	    [null, null, "it has 2 lines that could not be read",
	    "the zone transfer failed"]);
});

test("a registry's names are looked up with no run to wait for", async () => {
	const fake = new Fake();
	const token = "r".repeat(43);
	fake.reporters = [{ by: "Someone", zones: ["example", "com.example"],
	    sha256: await hashOf(token) }];
	const named = (zone: string) => posted(zone, { ds: [{ algorithm: 13,
	    digest_type: 2, delegations: 1, examples: [`a.${zone}.`] }] });
	assert.equal(fake.alarm, null);
	// Those in zones below a TLD too.
	await fake.post(token, named("com.example"));
	assert.equal(fake.unproved.length, 1);
	await fake.post(token, named("example"));
	assert.equal(fake.unproved.length, 2);
	assert.notEqual(fake.alarm, null);
	assert.equal(fake.stops, 0);
});

test("a day's file that could not be written is written later",
    async () => {
	const fake = new Fake();
	await fake.hour();
	await fake.posts(...ALL);
	fake.running = false;
	const world = fake.world();
	world.store.finish = async () => { throw new Error("R2 is busy"); };
	const { hour, minute } = await import("../src/run.ts");
	fake.time += 60_000;
	await minute(world);
	assert.equal(fake.state!.run, null);
	assert.equal(fake.readings.length, 3);
	fake.later(1);
	await hour(world);
	assert.equal(fake.said("could not write the day's file").length, 2);
	assert.deepEqual(fake.finished, []);

	fake.later(1);
	await fake.hour();
	assert.deepEqual(fake.finished, ["2026-12-26"]);
	fake.later(1);
	await fake.hour();
	assert.deepEqual(fake.finished, ["2026-12-26"]);
	assert.equal(fake.started.length, 1);
});

test("a check-in that could not be stored is done again", async () => {
	const fake = new Fake();
	fake.broken = true;
	await assert.rejects(fake.hour());
	assert.equal(fake.started.length, 0);
	fake.broken = false;
	fake.later(1);
	await fake.hour();
	assert.equal(fake.started.length, 1);
});

test("what was read is kept if the Container cannot be stopped",
    async () => {
	const fake = new Fake();
	await fake.hour();
	await fake.posts(...ALL);
	fake.later(8);
	fake.stuck = true;
	await fake.minute();
	assert.equal(fake.stops, 1);
	assert.equal(fake.state!.run, null);
	assert.equal(fake.readings.length, 3);
	assert.deepEqual(fake.said("the Container did not stop cleanly")
	    .map((l) => l.why), ["Error: Network connection lost."]);

	// It is left alone for long enough to stop by itself, then told
	// again. No new run begins until it has stopped.
	await fake.minute(14);
	assert.equal(fake.stops, 1);
	await fake.minute();
	assert.equal(fake.stops, 2);
	fake.later(24);
	await fake.hour();
	assert.equal(fake.said("checked in").length, 1);
	fake.stuck = false;
	await fake.minute();
	assert.equal(fake.stops, 3);
	assert.equal(fake.running, false);

	// The last alarm finds nothing to do, and sets no other.
	await fake.minute(15);
	assert.equal(fake.stops, 3);
	assert.equal(fake.alarm, null);
	await fake.hour();
	assert.equal(fake.said("checked in").length, 2);
});

test("a Container that stops by itself loses only what it had not told",
    async () => {
	const fake = new Fake();
	await fake.hour();
	await fake.run(ALL[0]!);
	assert.equal(fake.state!.run, null);
	assert.deepEqual(fake.said("the Container stopped early")
	    .map((l) => [l.missing, l.first]), [[2, ["museum", "org"]]]);
	assert.deepEqual(fake.finished, ["2026-12-26"]);
	assert.equal(fake.stops, 0);
});

test("no zone is downloaded twice in a day if the Container cannot start",
    async () => {
	const fake = new Fake();
	const world = fake.world();
	world.container.start = async () => { throw new Error("no room"); };
	const { hour } = await import("../src/run.ts");
	await assert.rejects(hour(world));
	await fake.minute();
	assert.equal(fake.state!.run, null);
	fake.later(1);
	await fake.hour();
	assert.equal(fake.started.length, 0);
});

test("a report on a zone not asked for is refused", async () => {
	const fake = new Fake();
	fake.offered = ["com"];
	await fake.hour();
	assert.deepEqual(await fake.posts(ALL[2]!, ALL[0]!), [403, 200]);
	assert.deepEqual(fake.readings.map((r) => r.report.zone), ["com"]);
});

test("the log and the storage never hold a secret", async () => {
	const fake = new Fake();
	await fake.hour();
	await fake.run(...ALL);
	const secret = fake.started[0]!.REPORT_TOKEN!;
	const kept = JSON.stringify([fake.logs, fake.state, fake.offers,
	    fake.readings]);
	assert.equal(kept.includes(PASSWORD), false);
	assert.equal(kept.includes(TOKEN), false);
	assert.equal(kept.includes(secret), false);
});

test("pairs with no proof from today are tried again after the run, once",
    async () => {
	const fake = new Fake();
	const asked: string[] = [];
	const hour = async () => {
		const world = fake.world();
		// The proofs fail, which is not for this test.
		world.dns = { now: () => fake.time } as typeof world.dns;
		world.store.proven = async (zones) => {
			asked.push(...zones);
			return new Map();
		};
		await runHour(world);
	};
	fake.overdue = [{ zone: "com", candidates: [{ algorithm: 13,
	    digestType: 2, names: ["secret.com"] }] },
	    // Never proved, so there is nothing to ask, but it is logged.
	    { zone: "org", candidates: [{ algorithm: 13, digestType: 2,
		names: [] }] }];
	const said = () => fake.said("some zones had no proof today: " +
	    "trying again");
	await hour();
	await hour();
	assert.deepEqual(asked, [], "not while the run goes on");
	await fake.posts(...ALL);
	fake.running = false;
	await fake.minute();
	assert.equal(fake.state!.run, null);

	fake.broken = true;
	await hour();
	assert.equal(fake.said("could not try the proofs again").length, 1);
	assert.deepEqual(asked, []);
	fake.broken = false;
	await hour();
	assert.deepEqual(asked, ["com"]);
	assert.deepEqual(said().map(({ message, ...l }) => l),
	    [{ error: true, zones: 2, which: ["com", "org"] }]);
	await hour();
	assert.deepEqual(asked, ["com"]);
	assert.doesNotMatch(JSON.stringify([fake.state, fake.logs]), /secret/);

	// And the next day again, after its run.
	fake.time += 24 * 3600_000;
	await hour();
	await fake.posts(...ALL);
	fake.running = false;
	await fake.minute();
	await hour();
	assert.deepEqual(asked, ["com", "com"]);
});

test("a report that comes while proofs are tried again is not forgotten",
    async () => {
	const fake = new Fake();
	const token = "r".repeat(43);
	fake.reporters = [{ by: "Someone", zones: ["example"],
	    sha256: await hashOf(token) }];
	await fake.hour();
	await fake.posts(...ALL);
	fake.running = false;
	await fake.minute();
	fake.state!.unwritten = [];
	// A transfer to begin afterwards, which saves the state.
	fake.transfers = [{ zone: "se", servers: ["192.0.2.1"],
	    offered: "https://example.org/", by: "Someone" }];
	fake.overdue = [{ zone: "com", candidates: [{ algorithm: 13,
	    digestType: 2, names: ["a.com"] }] }];
	fake.alarm = null;
	const world = fake.world();
	world.dns = { now: () => fake.time } as typeof world.dns;
	world.store.proven = async () => {
		await fake.post(token, posted("example", { ds: [{ algorithm: 13,
		    digest_type: 2, delegations: 1,
		    examples: ["a.example."] }] }));
		// Its names will be looked up too.
		assert.equal(fake.unproved.length, 1);
		assert.equal(fake.alarm, fake.time + 60_000);
		const { stays } = fake;
		assert.ok(stays > fake.alarm);
		fake.time += 30_000;
		await fake.post(token, posted("example", { ds: [{ algorithm: 13,
		    digest_type: 2, delegations: 1,
		    examples: ["a.example."] }] }));
		assert.equal(fake.stays, stays + 30_000);
		return new Map();
	};
	await runHour(world);
	assert.deepEqual(fake.state!.unwritten, ["2026-12-26"]);
	assert.equal(fake.state!.again, "2026-12-26");
	assert.deepEqual(fake.state!.run!.zones, ["se"]);
});
