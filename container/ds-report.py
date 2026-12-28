#!/usr/bin/env python3
#
# ds-report.py: count the DS records in a zone, for https://tldparams.org/
#
#   dig @server fr axfr | python3 ds-report.py
#   named-compilezone -s full -o - fr fr.zone | python3 ds-report.py
#
# This prints totals, as JSON, and sends nothing. With --names, it adds a
# domain name as an example of each pair of algorithm and digest type; without
# it, no name registered in the zone is ever printed. If it cannot count the
# zone, or that takes more than six hours, the report says why, and has no
# totals.
#
# To have it send us exactly what it printed, make a token first:
#
#   python3 ds-report.py --new-token FILE
#
# Keep FILE to yourself, and send us the line that this prints, which is no
# secret. Once we have said yes, add --zone fr --send FILE.
#
# Copyright (c) 2026 Joe Abley
#
# Permission to use, copy, modify, and distribute this software for any
# purpose with or without fee is hereby granted, provided that the above
# copyright notice and this permission notice appear in all copies.
#
# THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
# WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
# MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
# ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
# WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
# ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
# OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
#
# Where any part of this software is not protected by copyright, the
# author claims no rights in it, and anyone may use, copy, modify and
# distribute it for any purpose without restriction. The disclaimer
# above applies to it too.

import argparse
import hashlib
import json
import os
import re
import secrets
import signal
import sys
import time
import urllib.error
import urllib.request

URL = "https://tldparams.org/report"
WAITS = 10, 60, 300  # seconds before each new attempt to send


class Failed(Exception):
    """The zone could not be counted. The message says why."""


def count(lines, names, skip):
    """Read a zone, one whole record to a line, and return what it holds."""
    zone = serial = last_type = last_ns = last_ds = shortest = None
    records = unreadable = soas = delegations = signed = 0
    totals, examples = {}, {}

    for line in lines:
        if line.startswith(";"):
            # Whatever feeds us a zone can say why it could not.
            if line.startswith("; failed: "):
                raise Failed(line[len("; failed: "):].strip())
            if re.search("failed|error|timed out", line):
                raise Failed("the zone transfer failed")
            continue
        try:
            owner, ttl, rrclass, rrtype, rdata = line.split(None, 4)
        except ValueError:
            unreadable += not line.isspace()
            continue
        rrtype = rrtype.upper()
        if not ttl.isdigit() or rrclass.upper() != "IN":
            unreadable += 1
            continue
        records += 1
        last_type = rrtype

        if rrtype == "SOA":
            owner = owner.lower()
            if zone not in (None, owner):
                raise Failed("there is more than one zone")
            if zone is None and shortest == owner:
                delegations -= 1  # the zone's own NS records came first
            if serial not in (None, int(rdata.split()[2])):
                raise Failed("its SOA records have different serial numbers")
            zone, serial = owner, int(rdata.split()[2])
            soas += 1
        elif rrtype == "NS" and owner != last_ns:
            last_ns = owner
            name = owner.lower()
            if name != zone and name not in skip:
                delegations += 1
                # No name in a zone is shorter than the zone's own.
                if zone is None and len(name) < len(shortest or name + "."):
                    shortest = name
        elif rrtype == "DS" and owner.lower() not in skip:
            try:
                tag, algorithm, digest_type, digest = rdata.split(None, 3)
                pair = int(algorithm), int(digest_type)
                bytes(pair)  # each fits in an octet
                bytes.fromhex(digest)
            except ValueError:
                unreadable += 1
                continue
            if owner != last_ds:
                last_ds = owner
                signed += 1
                seen = set()
            if pair not in seen:
                seen.add(pair)
                totals[pair] = totals.get(pair, 0) + 1
                if totals[pair] <= names:
                    examples.setdefault(pair, []).append(owner.lower())

    if zone is None:
        raise Failed("there is no SOA record" if records or unreadable
                     else "there was nothing to read")

    pairs = []
    for pair in sorted(totals):
        entry = {
            "algorithm": pair[0],
            "digest_type": pair[1],
            "delegations": totals[pair],
        }
        if names:
            entry["examples"] = examples[pair]
        pairs.append(entry)

    return {
        "zone": zone,
        "serial": serial,
        "records": records,
        "unreadable": unreadable,  # lines that are not a whole record
        "soas": soas,  # a transfer has two, the second at the end
        "last_type": last_type,
        "delegations": delegations,
        "signed": signed,
        "ds": pairs,
    }


def layout(report):
    """JSON for people to read: one member, or one item of a list, a line."""
    members = []
    for key, value in report.items():
        text = json.dumps(value)
        if isinstance(value, list) and value:
            items = ",\n".join("    " + json.dumps(item) for item in value)
            text = f"[\n{items}\n  ]"
        members.append(f"  {json.dumps(key)}: {text}")
    return "{\n" + ",\n".join(members) + "\n}\n"


def send(report, token):
    request = urllib.request.Request(
        URL,
        data=report.encode(),
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "User-Agent": "ds-report",
        },
    )
    for wait in (*WAITS, None):
        try:
            with urllib.request.urlopen(request, timeout=60) as answer:
                return answer.read().decode().strip()
        except urllib.error.HTTPError as error:
            if wait is None or error.code < 500 and error.code != 429:
                why = " ".join(error.read(200).decode("ascii", "replace").split())
                raise OSError(f"HTTP {error.code}: {why}")
        except OSError:
            if wait is None:
                raise
        time.sleep(wait)


def new_token(path):
    """Make a token in a new file that only its owner can read."""
    token = secrets.token_urlsafe(32)
    with open(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600),
              "w") as token_file:
        print(token, file=token_file)
    print("sha256", hashlib.sha256(token.encode()).hexdigest())


def too_long(signum, frame):
    raise Failed("it took too long")


def now():
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def absolute(name):
    return name.lower().rstrip(".") + "."


parser = argparse.ArgumentParser(description="Count the DS records in a zone.")
parser.add_argument("--zone", type=absolute,
                    help="the zone that this should be; --send needs it, so "
                    "that a failure can say which zone it was")
parser.add_argument("--names", metavar="N", type=int, nargs="?", const=1,
                    default=0, help="add up to N example domain names for "
                    "each pair (one, if N is left out)")
parser.add_argument("--skip", metavar="ZONE", nargs="+", default=[],
                    type=absolute, help="leave out delegations to the "
                    "registry's own zones, such as com.au")
parser.add_argument("--send", metavar="FILE",
                    help="send the report, using the token in FILE")
parser.add_argument("--hours", metavar="H", type=float, default=6,
                    help="give up after H hours (6, if this is left out)")
parser.add_argument("--new-token", metavar="FILE",
                    help="make a token in a new FILE, and print what to send "
                    "us for it; nothing else is done")
args = parser.parse_args()
if args.new_token:
    new_token(args.new_token)
    sys.exit()
if args.send and not args.zone:
    parser.error("--send needs --zone")

# Later versions may add to this. "version" changes only if something that is
# here already changes its meaning.
report = {
    "version": 1,
    "ok": True,
    "started": now(),
    "finished": None,
}
try:
    if hasattr(signal, "setitimer"):  # Windows has none
        signal.signal(signal.SIGALRM, too_long)
        signal.setitimer(signal.ITIMER_REAL, args.hours * 3600)
    with open(0, encoding="latin-1") as zone_data:
        found = count(zone_data, args.names, set(args.skip))
        if hasattr(signal, "setitimer"):
            signal.setitimer(signal.ITIMER_REAL, 0)
    if args.zone not in (None, found["zone"]):
        raise Failed("this is a different zone")
    report.update(found)
except Failed as failure:
    # No totals: those of part of a zone would mislead.
    report.update(ok=False, zone=args.zone, error=str(failure))

report["finished"] = now()
text = layout(report)
print(text, end="")
if args.send:
    with open(args.send) as token_file:
        token = token_file.read().strip()
    try:
        print(send(text, token), file=sys.stderr)
    except OSError as error:
        sys.exit(f"ds-report: the report was not sent: {error}")
sys.exit(0 if report["ok"] else 1)
