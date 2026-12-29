# 0006. Zones below a TLD

- **Status:** Accepted (Joe, 25 December 2026); built, but for what
  statements say of a zone
- **Recorded:** 25 December 2026

## Decision

Some registries register names in zones below their TLD: com.br, co.uk,
net.nz. A TLD's evidence can come from several zones, its own and those.

- **Evidence is kept by zone.** The TLD keeps one row on the front page. A
  dot means that the value was seen in at least one of its zones, and the
  count of domains is the sum of those that we read. It counts once in every
  share. Its page has a table with a row for each of its zones, since their
  allowlists may differ, and each zone has a page.
- **A zone run by another registry counts too**, such as one for
  universities. The row says "somewhere in this TLD", and the TLD's page
  says where.
- **The records for the zone itself are not evidence.** The DS records for
  org.ee in .ee are there for a registry's own zone, and do not show what is
  accepted from anyone else. They count in no total.
- **`zones.json` lists the zones**, once a person has checked them. A name
  that a private company sells names under, such as uk.com, stays out.

The first step is the third point, for .ee and .pro, which we read already.
The rest was built on 29 December 2026:

- A proof goes through every zone from the root zone to the one that it is in.
  The signature on a zone's DS records says which zone is above it, since that
  need not be at the next label.
- A TLD's page has the table of zones, and under it one grid that adds them
  up. Its evidence is its own zone's, and each other zone's is on that zone's
  page, at `/ds/zone/com.example`.
- A pair's page lists zones, and counts TLDs.
- A zone that a registry may report on (`reporters.json`) is one that we know
  of, whether it is in `zones.json` or not. If our own
  Container reads the TLD's zone, list the zone below it in `zones.json` too:
  that is what leaves its DS records out of the TLD's totals.

A registry's statement is still about a TLD, and is shown on that TLD's page
alone. It can name a zone once a registry says something of one.

## Reason

On 25 December 2026, about 1,460 names on the Public Suffix List were zones
directly below 155 TLDs, and 1,085 of those, below 94 TLDs, were signed.
Without them we would miss most of what .uk and .br accept, since that is
where most of their names are registered.

Not every such name is a zone. co.jp is not, nor is any state's code in .us,
so example.co.jp and state.mn.us are delegated by .jp and .us themselves,
and `ds-report.py` counts them as it is.

For .ee we list the three that EENet's name servers have, and for .pro the
eleven that its own do. aip.ee, gov.ee and riik.ee are zones on the Public
Suffix List too, but we could not confirm that others register names in
them, so they still count as delegations.
