# Credit Caddy Card Catalog

Static JSON feed describing the credit cards known to [Credit Caddy](https://github.com/justincoleman/CreditBenefitsTracker), an iOS app for tracking credit card benefits and rewards programs.

This repo is the source of truth for the in-app card catalog. The iOS client fetches `cards.json` from the `main` branch on cold launch and uses it to:
- Populate "Add from template" when users add a new card
- Detect when an existing user's card has diverged from the current catalog (field changes, added/removed credits) and surface those as suggestions — never applied silently

## Update model

- **Catalog updates are agent-maintained.** A scheduled Claude task runs once a month (1st of the month, 12:00 UTC), re-verifies each card's fields against the issuer's own website, and opens a pull request. A human (the app owner) reviews and merges.
- **No manual edits to `cards.json` on `main`.** All changes land via PR so the validation gate runs. Manual changes are welcome via PR.
- **Every data change must advance freshness metadata.** If any card data changes, update top-level `lastUpdated` (ISO 8601 UTC). Keep `version` as the current date tag (`YYYY.MM.DD`) and never move it backward. The iOS app compares `lastUpdated` to decide whether to fetch, cache, and reconcile earn-rate metadata; stale timestamps can leave users on old card data.
- **GitHub `main` is the source of truth.** After a catalog PR merges, sync the app's bundled `Resources/CardCatalog.json` from this repo's `cards.json` before cutting an app build. The bundle is the offline fallback, but it should never be treated as more authoritative than this repo.
- **Every mutable field requires a citation.** The agent writes a `sources` map on each card whose URLs point back to the issuer's domain. If the agent can't cite a value on a given run, it leaves the prior value in place.
- **Annual fee changes require two independent citations** on the issuer's domain.
- **Nothing gets deleted.** Cards that go away are marked `discontinued: true`; they stay in the catalog so that users who still have the card continue to have their stable id resolve.
- **Every data PR updates [`CHANGELOG.md`](CHANGELOG.md).** One entry per change, written for app users, under a heading matching the catalog `version` tag. The changelog is the public freshness record the app markets on; a data merge without a changelog entry is incomplete.

## Freshness commitments

The changelog above is the public record against these targets:

| Trigger | Target |
| --- | --- |
| Major issuer changes (benefit refresh, fee change on a flagship card — e.g. an Amex Platinum or CSR refresh) | Reflected on `main` within **48 hours** of the issuer's announcement |
| Community reports via the [benefit change report](.github/ISSUE_TEMPLATE/benefit-change-report.yml) issue template, with an issuer source link | Verified and merged within **48 hours** |
| Quarterly rotating 5% categories | Published in `rotating-categories.json` **before the activation window opens** |
| Everything else | Caught by the monthly full-catalog audit (1st of the month) |

Detection runs on three channels: a daily news watcher (`local/watch-news.sh`) that scans points-press RSS feeds (Doctor of Credit, Frequent Miler, TPG) for headlines matching catalog cards and files a `data-report` issue when it finds a concrete change; community reports via the issue template; and the monthly full audit as the floor for quiet changes that never make the news. A hotfix lands as a normal PR through the same validation gate, without waiting for the monthly run.

The monthly agent and the news watcher both run on a Mac at home, so a weekly GitHub workflow (`freshness`) checks from outside that they are still landing. It reads `lastVerified` on every active card and opens the issue "Catalog is overdue for re-verification" when more than 10% of cards are over 45 days old, or any card is over 100 days old. It never edits catalog data, and it closes the issue itself once the catalog is current again.

## Agent scope

The scheduled agent audits the full catalog. It derives the work queue from
`cards.json`, groups cards by issuer, verifies card facts against issuer-owned
sources, and opens a PR only when catalog data changes.

## File layout

| File | Purpose |
| --- | --- |
| `cards.json` | The live catalog the iOS app consumes |
| `CHANGELOG.md` | Public record of every data change, newest first |
| `schema.json` | JSON Schema used by the PR validation workflow |
| `scripts/audit_card_catalog.py` | Local optimizer-readiness audit for source coverage, verification coverage, and earn-rate quality |
| `.github/workflows/validate.yml` | Validates every PR: schema, sanity ranges, issuer-domain sources, link-rot |
| `scripts/freshness.mjs` | Reports how long ago each card was last verified, and whether the catalog is overdue |
| `.github/workflows/freshness.yml` | Weekly check that the monthly re-verification is still landing; opens one issue when it is not |

## Schema

See [`schema.json`](schema.json) for the authoritative spec. Summary:

```jsonc
{
  "schemaVersion": 1,                   // bumps only on breaking client changes
  "version": "2026.04.24",              // YYYY.MM.DD, advances on every merge to main
  "lastUpdated": "2026-04-24T12:00:00Z",// ISO 8601 UTC
  "cards": [
    {
      "id": "american-express-platinum-card",
      "cardName": "Platinum Card",
      "issuer": "American Express",
      "annualFee": 895,
      "noForeignTransactionFees": true,
      "earnRates": [ /* ... */ ],
      "baseEarnRate": 1.0,
      "rewardProgram": "American Express Membership Rewards",
      "affiliateUrl": null,
      "colorHex": "BFC0C0",
      "benefits": [ /* ... each may carry an optional editorial "guide" and optional "merchantPatterns" (statement-matching words) ... */ ],
      "cardGuide": {                     // optional, curated editorial (not agent-maintained)
        "overview": "How to think about this card…",
        "sections": [ { "title": "Is the fee worth it?", "points": ["…"] } ]
      },
      "discontinued": false,             // optional
      "lastVerified": "2026-04-24T12:00:00Z",  // optional; set by the agent on re-verify
      "sources": {                       // optional; set by the agent per changed/new field
        "annualFee": ["https://americanexpress.com/...", "https://americanexpress.com/..."],
        "benefits.uber-cash": "https://americanexpress.com/..."
      }
    }
  ]
}
```

`sources.annualFee` may be a single URL (unchanged) or an array of exactly two URLs (on change — see the two-citation rule).

**Editorial content.** `benefits[].guide` (whatItIs / howItWorks / maximizingTips) and the card-level `cardGuide` are curated by hand from research — they answer "how do I get the most out of this card?" The monthly issuer-verification agent **preserves them verbatim and never authors or overwrites them**; it only verifies factual fields (fees, rates, benefit existence, signup bonus) against issuer sources. They're exempt from the issuer-only citation rule. Every active benefit with a dollar amount should have a guide: the app shows its first `howItWorks` step as the Tracker's "How to use it" line, so that step names where to go and what to pay with. The validator fails a PR on filler guide text or a first step under 30 characters, and warns when a dollar benefit has no guide.

**Merchant patterns.** `benefits[].merchantPatterns` — uppercased statement-merchant words (e.g. `"SAKS"`, `"UBER EATS"`, `"BAGGAGE FEE"`) that let the app match statement transactions to benefits for the screenshot/statement import feature. From app version 2027.1 a pattern matches whole words only, so list run-together, plural and longer spellings separately (`"DISNEY PLUS"` and `"DISNEYPLUS"`, `"UNITED AIR"` and `"UNITED AIRLINES"`). Older versions match any substring, so a pattern must also be safe inside a longer word. Validated against real statements rather than issuer pages, so like editorial content the agent preserves them verbatim; changes come from curators (with a "manual review" flag when a benefit's merchant clearly changed).

## Source of truth rules

- URLs in `sources` must be HTTPS and must be on the issuer's own domain. No third-party blogs, press-release wires, or aggregators.
- Approved issuer domains are maintained in `scripts/validate.mjs` and mirrored
  in `local/agent-prompt.md`. The current full-catalog set covers American
  Express, Apple, Bank of America/Alaska, Barclays/co-brand airline domains,
  Capital One, Chase, Citi, Bilt, Discover, US Bank, and Wells Fargo.
- The validation workflow re-checks every `sources` URL on every PR and blocks merge on 404/5xx.

## Consuming this catalog

The iOS client fetches:

```
https://raw.githubusercontent.com/justincoleman/credit-caddy-card-catalog/main/cards.json
```

If the fetch fails or the `schemaVersion` is higher than the client understands, the client falls back to its bundled copy. The client never writes catalog changes directly into user records — it only ever surfaces them as per-field suggestions the user can accept individually.

## License

The data here is assembled from publicly available information on the issuers' own websites. Issuer names, card names, and program names are the trademarks of their respective owners. The JSON structure and tooling in this repo are available under the MIT License.
