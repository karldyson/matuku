# 0007. One report, from every collector

- **Status:** Accepted (Joe, 28 December 2026)
- **Recorded:** 28 December 2026

## Decision

A registry that will not give us its zone may still count it for us. One
script, `container/ds-report.py`, does the counting, and our own Container
runs the same one on every zone that it reads. Each run makes a report, in
JSON, and posts it to https://tldparams.org/report. What comes from the
Container and what comes from a registry goes through the same checks.

- **The script is Python 3**, its standard library alone, in one file that
  someone can read before running it. It replaces `zone.awk`.
- **No name is in a report unless `--names` asks for it.** Our Container
  asks for eight for each pair, to look up in the DNS.
- **A report can grow.** We ignore members that we do not know. `version`
  changes only if a member that is there already changes its meaning.
- **A failure is reported too**, with `ok` false, a reason and no totals. The
  script gives up after six hours, so that a stalled transfer is one.
- **`ok` says that the script counted what it was given**, not that this was
  the whole zone. A zone that we read must end with its SOA. A registry may
  count its zone file, which has one SOA, so there we ask only that every
  line could be read.
- **A registry makes its own token**, with `--new-token`, and sends us only
  its SHA-256. `reporters.json` has that beside the zones that it may report
  on. The Container's token is made for each run, and is no use after it.
- **The site says when the numbers are the registry's own**, and shows proofs
  only if it gave us names.
- **Zones below a TLD** may be reported on, and are kept. They are shown once
  the rest of decision 0006 is built.

`/contribute` tells registries how to do this, and the other two ways.

## Reason

Some registries have told the maintainer that they will never share a zone.
Totals give nothing away, and a registry can see that by reading the script
and what it prints.

Running it ourselves tests it every day, on a thousand zones, and means that
we ask of nobody what we do not do. It also takes away a second format, and
the polling of the Container for it.

A token is 32 random octets, so its SHA-256 can be public. That way no
secret of a registry's passes through e-mail, a dashboard or us, and
adding, changing or removing one is a pull request that anyone can see.

Python takes about as long as mawk did: 1.1 seconds against 1.2 for 2.2
million records like COM's (28 December 2026).

## What was lost

A reading no longer has the file's size and date, which nothing showed. For a
zone that is cut short, the reason has the type of the last record and how
many SOAs there were, and no longer how many lines came after the last.

## If the reports stop

No script can report that it did not run. `/status` lists every zone that we
should have data for and do not, a registry's as well as our own.
