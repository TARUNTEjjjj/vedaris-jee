# Vedaris

**A focused JEE Advanced workspace, built around understanding.**

Vedaris carries the chapter → practice → timed session → review → progress structure of [Avenquellis](https://github.com/TARUNTEjjjj/avenquellis-web) and [Axiom SAT](https://github.com/TARUNTEjjjj/axiom-sat) into Physics, Chemistry and Mathematics. Indian-rooted branding, an uncluttered workspace, and explicit content provenance are central to the project.

**[Open Vedaris on Cloudflare](https://vedaris-jee.pages.dev)** · [Content pipeline](docs/CONTENT-PIPELINE.md) · [Architecture](docs/ARCHITECTURE.md) · [Roadmap](docs/ROADMAP.md)

## Current release: 0.5

| Capability | Shipped scope |
| --- | --- |
| PCM chapter library | 54 chapter records, 18 per subject; chapters without practice families are labelled |
| Original practice | 38 deterministic families (13 Physics, 12 Chemistry, 13 Mathematics), including 8 multi-concept families checked by a separate exact-arithmetic oracle; finite seeded variants and worked solutions. See [original practice coverage](docs/ORIGINAL-PRACTICE.md) |
| Historical archive | 79 source records spanning every year **1978–2026** |
| Official full papers | 40 English papers from **2007–2026**, with HTTP, content-type and PDF-signature checks |
| Older source collections | 39 collections from **1978–2006**, explicitly labelled partial |
| Study dashboard | Daily first-attempt goal, seven-day activity, subject progress, resume and chapter recommendations |
| Reviewed PYQ bank | 510 actual questions across 2022–2026, 170 per subject, original Vedaris explanations, 279 unique figures and chapter tags |
| Full historical mocks | Both papers for every year from 2022–2026; ten complete papers, each 180 marks and 180 minutes, preserving order, section marking and final-key exceptions |
| PYQ practice | Chapter, subject, year and response-type filters; custom sets; exact missed-question retry; source-backed two-paper exam days with an explicit inter-paper break (2022–2026); last 20 reports and JSON backup/restore |
| Concept test centre | 6/12/30-question original PCM sets plus custom chapter sessions; separate from historical mocks |
| Exam workspace | Subject navigation, five palette states, per-question active time, submission summary, autosave and reload resume |
| Original-practice analysis | Last 50 completed concept reports, score trends, subject breakdown, weak-chapter priorities and exact missed-question retry |
| Revision notebook | First-attempt errors and saved questions, cause labels, 1,000-character notes, resolution state and exact revision sets |
| Progress | First-attempt deduplication, 1,000-record bound, regraded JSON imports and exports |
| Question studio | Reproducible seeds, worked reasoning and saved questions |
| Paper workspace | External source link, independent study timer, saved working notes and notes export |
| Content ingestion | Strict reviewed-question schema, source and marking evidence, atomic staging, no silent publication |

**The 40+ year complete playable PYQ bank is not finished.** The playable bank covers five years, **2022–2026**. Years **1978–2021 are not playable**; their source links are not counted as solved questions or full mocks. Older collections are explicitly partial.

| Year | Paper 1 | Paper 2 | Physics | Chemistry | Mathematics | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 2022 | 54 | 54 | 36 | 36 | 36 | 108 |
| 2023 | 51 | 51 | 34 | 34 | 34 | 102 |
| 2024 | 51 | 51 | 34 | 34 | 34 | 102 |
| 2025 | 48 | 48 | 32 | 32 | 32 | 96 |
| 2026 | 48 | 54 | 34 | 34 | 34 | 102 |
| **Total** | **252** | **258** | **170** | **170** | **170** | **510** |

Every listed paper carries 180 marks and lasts 180 minutes; question counts and section rules vary by year. The PYQ workspace exposes year-by-subject coverage as well as chapter filters.

Original practice is distinct from PYQs. The present families are concept practice, not calibrated JEE Advanced mocks or a complete chapter curriculum. Vedaris does not predict a rank or admission outcome.

## Run locally

Node.js 22 or newer and Python 3 are sufficient. There are no npm runtime dependencies or install step. Pinned MIT-licensed KaTeX 0.19.1 and its chemistry extension are vendored for build-time MathML compilation; the browser loads no external mathematics library.

```sh
npm test
npm run validate:archive
npm run build
npm start
```

The browser release gate is the one step that needs an install. It uses dev-only Playwright and axe-core, and nothing from it ships. Run `npm ci && npx playwright install chromium && npm run test:browser`. It checks keyboard and screen-structure journeys, WCAG rules, narrow viewports, reduced motion, offline and storage failures, reader tabs, an upgrade during an active paper and full-corpus timing. See [docs/BROWSER-RELEASE-GATES.md](docs/BROWSER-RELEASE-GATES.md).

Open `http://127.0.0.1:4173/`. Rebuild after changing reviewed content. `npm run serve` is available for source UI development, but the playable PYQ bank is generated by the build and should be tested with `npm start`. Serve over HTTP; ES modules do not work correctly from `file://`.

`npm test` includes browser UI tests that drive a local headless Google Chrome or Chromium over the DevTools protocol, without an npm dependency. Set `CHROME_PATH` if Chrome is not in a standard location. Without Chrome they are skipped locally; in CI (`CI` set) a missing browser fails the run.

The build uses an explicit public-file list, validates the archive, checks JavaScript syntax, and emits an integrity-checked application cache. It does not publish documentation, tests, staged imports, credentials, or Git metadata. The application shell, fonts and content index are precached. Opening PYQ practice downloads the ten paper bundles with at most four requests at once; figures load as their questions appear. Successfully verified content is cached on demand. External papers are not cached. Existing app tabs must close before an installed update activates, so an active timed session is not interrupted.

## Repository structure

```text
assets/              Browser UI, responsive design, route controllers
src/questions/       PCM taxonomy, seeded generators, exact answer grading
src/practice/        Pure session state, deadlines, restore and review
src/learning/        First-attempt progress, session history, notebook and statistics
src/archive/         Source catalog, coverage filters, import schemas
src/content/         Reviewed question registry, grading and historical sessions
content/             Curated paper bundles, marking configurations and review audit
data/archive.json    Historical source manifest (external links only)
scripts/             Build, archive validation and reviewed PYQ staging
tests/               Content, generation, grading and state regressions
docs/                Architecture, content pipeline and release roadmap
```

The application keeps these components in one repository, matching SAT's small dependency footprint while preserving the separation of responsibilities used by the CMI project. It does not pretend to ship Avenquellis's C++/Wasm engines, proof grading, or cloud model services.

## Archive provenance

The [official JEE Advanced archive](https://jeeadv.ac.in/archive.html) supplies papers through 2025; the [official homepage](https://jeeadv.ac.in/) supplied 2026 papers when checked on 11 November 2026. Older [ExamGOAL year collections](https://pdf.questions.examgoal.com/past-years/year-wise/jee/jee-advanced) are third-party and partial. Source dates and delivery checks are recorded separately from content completeness.

Question papers and third-party questions retain their owners' rights. The reviewed 2022–2026 bank uses transcriptions from [propar2750/jee-advanced](https://huggingface.co/datasets/propar2750/jee-advanced/tree/2580e96f1e74343e1d478509187f16fe58dbab85), pinned to that revision. Its license covers transcriptions, structure and annotations; the dataset expressly attributes original questions, keys and figures to the organising IITs. Full official PDFs and MARKS content are not bundled. New Vedaris worked explanations were independently derived and checked using Codex against official papers and final keys, including archived official-origin keys. Source pages, hashes and review qualifications are recorded in `content/review-audit.json`. Reviews are explicitly AI-assisted, not human editorial certification. Unresolved source wording and unexplained official alternatives remain disclosed in the affected explanations. See `content/UPSTREAM-LICENSE.txt` for the upstream scope and notice. See [content pipeline](docs/CONTENT-PIPELINE.md).

The bounded older-source audit found partial commercial year indexes, publisher reprints without an established redistribution grant, inaccessible scan links, and candidate datasets that were selected recent questions or statistics rather than the advertised historical question bank. These findings describe the sources inspected; they do not establish that no usable legacy corpus exists.

## Data and privacy

This is a browser-local learning application with no account sync, student analytics or cloud assessment. Browser storage may be unavailable or evicted. The concept-practice export covers first attempts. PYQ practice separately exports/restores its active session and latest 20 reports, regrading canonical question IDs on restore. Paper notes have their own export; concept history, notebook annotations, goals and bookmarks remain local. Corrupt saved data is preserved rather than silently replaced. Fonts are self-hosted with the site. Ordinary Cloudflare hosting and external paper requests are handled by those providers.

Answer keys ship in the source for learning and review. This is not a secure examination system. Backup validation protects data consistency, not against a user deliberately editing their own learning history.

## Ownership

Created and maintained by **Tarun Tej**. Original project code is MIT licensed. Bundled fonts use the SIL Open Font License, with notices in assets/fonts/. The project code licence does not grant rights in underlying examination materials; their source attribution and upstream license scope are recorded separately. Vedaris is independent of the IITs, JEE Advanced and archive providers.

## Cloudflare production and the 10,000-user target

The public deployment is **https://vedaris-jee.pages.dev/**. The GitHub source is public. The earlier ChatGPT Site is a separate private preview, not the production address; browser-local progress does not automatically move between domains.

This release is designed for a target of 10,000 concurrent open study sessions: Cloudflare serves immutable static assets and the browser generates, scores and stores practice. It has no application server, database, per-user API or cloud grading call to saturate. **A 10,000-user production load test has not been completed.** See [capacity model and test protocol](docs/CAPACITY.md) for the distinction between open sessions, cold-launch bursts and measured capacity.

Production hardening includes content-hashed releases, integrity-checked offline assets, immutable browser caching, revalidated entry points, self-hosted fonts, a compressed application-cache budget, and an exclusive browser writer guard. A second tab is read-only to prevent lost saved answers; browsers without Web Locks can practise in memory and export progress. Chapter setup disables question counts that exceed available distinct variants.

Deploy from a tested checkout with the existing authenticated Cloudflare account:

```sh
npm run deploy
npm run check:live
```

`wrangler.jsonc` names the existing direct-upload Pages project. Deployment builds the current release, fetches and hash-checks all earlier immutable releases from production, then checks the combined artifact before pinned Wrangler uploads `dist/`. This keeps uncached paper bundles and figures available to students with an older tab open. Retention fails closed on corrupt assets or the 18,000-file / 500 MiB retained-content limits; it never silently removes old versions. No Functions or `_worker.js` are deployed. GitHub Actions validates each push and retains the build artifact; production publishing is an explicit command. No Cloudflare credential is stored in Git.

`npm run check:release` verifies hashes, static-only output and payload budgets. `npm run check:live` verifies production bytes, cache/security headers, 404 handling and a bounded 5-concurrent-request smoke probe. That probe is not a 10,000-user test. Use the staged k6 profile in [scripts/loadtest.js](scripts/loadtest.js) for a separately provisioned representative load run.

For rollback, build the desired source revision using the current release-retention tooling, retain the immutable files from current production, and deploy the checked combined artifact. Do not select an old deployment directly in the Pages dashboard: that would remove newer asset URLs still used by open tabs. Keep source and generated build identities with the deployment. The service worker does not force an update into an active test; users close old tabs and reopen to activate a newly installed release.

## Product direction

The learner workflow is inspired by the capability split between MathonGo MARKS (chapter practice and revision) and Quizrr (tests and analysis), with original Vedaris branding and implementation. See [product scope](docs/PRODUCT.md) for the feature benchmark and remaining content gaps.

Active question time counts only the visible practice screen, including its submit dialog. Elapsed session time includes time away. Legacy sessions without recorded timing remain unknown. Session history retains the latest 50 completed sessions and is separate from first-attempt progress; notebook resolution is a learner decision and never rewrites the original score. The original-practice progress export covers first-attempt answers only, and the PYQ backup covers the active historical attempt and latest 20 reports. The complete workspace backup on Saved & backups exports every local store in one versioned file; restore validates it in full, discloses duplicates and unresolved references, offers merge or replace, and first keeps a pre-restore copy. See [workspace backup](docs/ARCHITECTURE.md#complete-workspace-backup).

The 0.5 PYQ workspace retains stable, revisioned question IDs and the compatible bank identity so earlier attempts survive this expansion. It grades exact numbers, discrete alternatives, inclusive ranges, disjoint accepted intervals and official alternative option sets. Section-specific partial marks and penalties are preserved, including the 2026 multiple-correct penalty of −1. Officially dropped questions receive their published bonus marks even when blank; bonuses are excluded from accuracy. Matching lists, shared passages and diagram labels are preserved.


### Export session analysis

Analysis now exports validated completed-session summaries as CSV for personal
spreadsheets. Scores are recalculated from question identities and responses;
backup-supplied totals are ignored. The export includes UTC completion times,
mode, subject, outcomes, marks, accuracy and timing. Blank timing means unknown,
and blank accuracy means no answered questions. It does not include notes or
individual answers and does not change saved history. These are original-practice
session summaries, not PYQ attempts or exam-rank predictions.

## GitHub resource collection

Explore the project-specific [resource catalog](resources/README.md): curated references, star-ranked discovery, dated source metadata, cached failure recovery and an optional read-only server API. The catalog snapshot is updated manually rather than by scheduled GitHub Actions. The resource library reads the latest GitHub snapshot with a bundled offline fallback; application-code updates still follow the existing deployment process.

The web resource library now checks for fresh public metadata every 15 minutes while an app tab is open and saves the latest validated collection for offline visits. It shows successful-check and source-observation dates separately, preserves good data during failures, and keeps its offline storage separate from application progress. See [resource update and offline behavior](resources/README.md#automatic-checks-and-offline-collections-in-the-web-app).

## Local traffic check

When a local resource catalog is available, background updates spread over 30 seconds at startup and after each 15-minute interval. Opening the library or refreshing manually checks immediately.

After building, run `node scripts/check-capacity.mjs dist`. The local HTTP model revalidates the entry page for 25,000 visits with 99% current validators and checks the release marker where present. It uses up to 24 concurrent requests. It excludes real browsers, cold asset downloads, application APIs and production CDN behavior.
