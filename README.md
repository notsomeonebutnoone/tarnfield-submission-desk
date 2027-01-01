# Tarnfield Submission Desk

Agents that prepare each broker submission for an underwriter's decision, built for Tarnfield Commercial Insurance (a fictional client) as the Lyzr Reimagination challenge.

**Before:** about 1,200 broker submissions a month land in one shared inbox. Nine underwriting assistants read every application, statement of values and loss run, key it into the policy system, check it against the appetite guide and chase the broker for what's missing. That takes around 45 minutes a file, half a day for a big property schedule. The first response to the broker takes three working days, while the broker is shopping the same risk to other carriers.

> **The live demo runs in demo mode.** It has no Anthropic API key, so the three agents are replaced by a built-in stand-in (`src/demo.js`) that answers from the sample answer key. Everything else is the real code: the appetite and authority rules, the queues, the decisions, the broker emails, the policy system stand-in and the hash-chained audit record. A banner on every page says so, and the audit record shows the model as `demo-stand-in`. With `ANTHROPIC_API_KEY` set, the same app calls Claude through the prompts and schemas in `src/agents/`. See [Demo mode and live agents](#demo-mode-and-live-agents).

**After:** the agents read the file the minute it arrives, fill in every field with the source line it came from, run the appetite and authority rules, write a one-page brief with a recommendation, and draft the email to the broker. An assistant checks the extraction in a few minutes and saves it to the policy system. An underwriter makes the quote, decline or refer decision with a written reason. Every step lands in a tamper-evident record that compliance can pull for any file.

## Who it's for

| Person | What they do in the desk |
| --- | --- |
| Underwriting assistant | Works the "check intake" queue. Hovers any value to see the document line it came from, corrects what's wrong (each correction is logged with a reason), sends the drafted broker request, saves the record to the policy system. |
| Underwriter | Works the "ready to decide" queue, sorted by start date, broker and time waiting instead of oldest first. Reads the brief and the appetite findings, then quotes, declines or refers. Can't quote above their authority or a guide exception; the product enforces it. |
| Senior underwriter, CUO | Get referrals. See which way the analyst leans, and decide. |
| Compliance lead | Pulls the decision record for any file: documents used (with SHA-256 fingerprints), corrections, agent runs with prompt and model versions, the recommendation, who decided and why. Checks the audit chain, runs the agent tests, sees who approved each change. |

Switch between these people with the "Signed in as" picker at the bottom of the sidebar. Adding `?as=marcus` (or `priya`, `elena`, `robert`, `grace`) to any URL opens the desk as that person.

## A five-minute walkthrough

The desk starts with eight sample submissions already in the inbox, each built to exercise a different path.

1. **Queue, as Priya (assistant).** Eight files, prioritised. Delmar Print Works is first: preferred broker, complete, in appetite, starts in a month.
2. **Delmar Print Works.** Hover the document icons to see where each value came from. Confirm intake. The record appears under Policy system.
3. **Switch to Marcus (underwriter).** Delmar is ready. The brief recommends quote with the reasons behind it. Record the decision with a sentence of rationale.
4. **Harbor Ridge Cold Storage.** $23.5M TIV, ammonia refrigeration and a $362K loss event. Marcus can't quote it; the button says why. He refers it to Elena, who sees which way the analyst leans and decides. If she goes against it, she has to say why.
5. **Kestrel Auto Body.** No loss runs and an unknown sprinkler status. The broker email agent has already drafted the request. Send it as Priya, then add the broker's reply (the demo file is linked on the page) and watch the agents reassess.
6. **Gulf Breeze Restaurant Group.** Florida property, out of territory. The underwriter declines in a minute, and the agent drafts a decline note for the broker.
7. **Compliance, as Grace.** Open any audit record. Run the agent tests.

The other files: Blue Mesa Fireworks (prohibited class), Northgate Medical Office Park ($61.8M, goes to the CUO), Lakeview Senior Living (habitational, open claim in suit), Ironline Metal Fabrication (1928 building, missing construction for one location; the broker's reply is linked on the page).

`/present` has the slides used in the video.

## How it works

```
broker email + attachments
        │
        ▼
 ┌──────────────┐   PDFs go to Claude as documents; spreadsheets become CSV text
 │ intake agent │── every field with a cited excerpt, broker claims marked unverified
 └──────┬───────┘
        ▼
 ┌──────────────┐   plain code, not a model: class, territory, building age and
 │ appetite     │   construction, sprinklers, losses, completeness, authority,
 │ rules        │   each finding tied to a rule id in data/appetite-guide.json
 └──────┬───────┘
        ▼
 ┌──────────────┐   one-page brief, recommendation with reasons that point at
 │ analyst agent│   findings or fields; flags it if it disagrees with the guide
 └──────┬───────┘
        ▼
 ┌──────────────┐
 │ broker email │   request for what's missing, or the decline note
 │ agent        │
 └──────┬───────┘
        ▼
 assistant confirms ──▶ policy system API ──▶ underwriter decides ──▶ record
```

Why it's split this way:

- **The rules are code.** Appetite, territory and authority have to give the same answer every time, and an auditor has to be able to trace each one to a line in the guide. A model doesn't add anything there, and it makes the answer harder to defend. The agents do what needs reading and judgment: pulling facts out of messy PDFs and spreadsheets, weighing them, and writing.
- **The analyst can disagree, but it can't hide it.** It gets the guide outcome as input. If it recommends something else it must set `disagrees_with_guide` and say why, and the brief shows that in a callout.
- **Missing information comes first.** Four in ten submissions arrive incomplete. Nobody can decide on those, so the first useful thing to do is ask the broker the same day, specifically.
- **People decide.** The agents never quote, decline or refer. Authority limits ($10M underwriter, $50M senior, CUO above that, guide exceptions to a senior at least) are enforced in the product, and a decision that differs from the agent needs its own reason.

### Agents

| Agent | Prompt | Input | Output |
| --- | --- | --- | --- |
| Intake | `src/agents/intake.js` | Broker email, PDFs, spreadsheets | Insured, coverage, locations, losses, class, evidence excerpts, broker statements, extraction notes |
| Analyst | `src/agents/analyst.js` | Extraction, rule findings, authority, guide outcome | Recommendation, confidence, brief, reasons with their basis, exposures, terms to consider, lean if referred |
| Broker email | `src/agents/brokerRequest.js` | What's missing, or the decline reason | Subject and body for an assistant to edit and send |

All three use Claude through the Anthropic SDK with structured outputs (`src/llm.js`), so each response is validated against a schema before anything uses it. Requests use the server-side fallback, so a refused request is retried on a fallback model instead of failing. Every call records the agent, prompt version, model that served it, tokens and time, and that goes into the audit log.

### The record

`src/store.js` keeps an append-only event log where each event includes the hash of the one before. Change or delete any past event and verification fails at that point. For each decision the record holds the documents used with their fingerprints, a digest of the extraction, the number of corrections, the findings that weren't a pass, the agent and guide versions, the recommendation the decider saw, who decided, their role, when, the reason, and the override reason if they went against the agent. Any file can be exported as JSON.

## Assumptions

The client answered five questions (summarised here). Everything else is an assumption, listed so Tarnfield can replace it with the real thing.

**From the client**

- The appetite guide is a 22-page PDF updated quarterly. Authority: underwriters to $10M TIV, seniors to $50M, then the CUO. Guide exceptions are always referred.
- The policy system has an API that can create and read records. Assistants key the details by hand today. The field list wasn't available.
- Files are worked oldest first; underwriters would like to see the start date and broker too. Success is a same-day first response for complete submissions. About a third get quoted and about a quarter of those are won.
- Auditors pick files at random and ask what Tarnfield knew and why it decided. Compliance will ask how agents are tested, who approves changes and how a decision is explained.
- A submission takes about 45 minutes; big property schedules take half a day. About four in ten arrive incomplete, most often missing claims history or building details.

**Assumed for the demo**

- **Appetite guide.** `data/appetite-guide.json` is my stand-in: accepted, referred and declined classes; territory (Florida, Louisiana, California, Hawaii and Alaska out for property; Texas inland only); buildings before 1940 referred unless roof, electrical, plumbing and heating were all updated in 20 years; frame over $5M and unsprinklered over $10M referred; any loss event over $250K, more than three property claims in five years, or an open GL claim in suit referred; $100M account maximum.
- **Required information.** Applicant details, an SOV with construction, year built, sprinklers and values for every location, five years of loss runs valued within 90 days, the effective date, requested GL limits and the property deductible.
- **Authority for referrals.** A guide exception goes to a senior even under $10M. Any underwriter can decline an out-of-appetite file. Only the CUO can quote a declined class or territory.
- **Policy system fields.** The stand-in at `/stub/policy-system/api/records` takes the fields an assistant would key for property and GL: insured, producer, term, limits, deductible, each location's COPE and values, prior losses, class code.
- **Priority.** Start date within 21 days, time waiting, preferred broker, and complete and in appetite all raise priority. Out-of-appetite files drop a little but are quick to clear.
- **Lines.** Property and general liability only, as in the brief. No rating or pricing; that stays in the policy system.
- **Broker email.** The shared inbox hands submissions to the desk (in the demo, through the New submission page or the samples). Replies go to an outbox on the Compliance page instead of a real mailbox.
- **Sign-in.** The demo uses a person picker. Production would use Tarnfield's single sign-on, with roles from their directory.
- **Storage.** A JSON file and a JSONL audit log on disk. Production would use a database and write-once storage for the log.
- **Retention.** None was given. The log is append-only and never pruned.
- **Value estimate.** 1,200 files a month at 45 minutes, falling to about 8 minutes of checking, frees about 740 assistant hours a month. Agent cost is about $0.15 a submission. Faster first responses should lift the win rate on quotes; Tarnfield's own broker data would show by how much.

## What I chose to finish, and what I didn't

Finished: the full path from broker email to a recorded decision, for every role in the brief; evidence for each extracted value; corrections with reasons; authority enforcement; the broker request and decline drafts; the follow-up path when the broker replies; the audit record and its verification; agent tests that compliance can run; a change log with approvals.

Not built: a live mailbox connection, rating, document classification beyond the four standard documents, a learning loop from underwriter overrides (the data for it is already in the log), and SSO.

## Testing

```
npm test          # 19 tests, no network: rules on all samples, workflow, authority, audit chain, demo mode
npm run eval      # runs the real agents on the 8 labelled submissions (needs an API key)
```

`npm test` uses a scripted stand-in for Claude (`test/fake-llm.js`) so the workflow can be tested without network access, and checks that demo mode reaches the expected outcome for all eight labelled samples.

`npm run eval`, and the "Run the tests" button on the Compliance page, check each sample's recommendation, authority, missing items and total insured value against `evals/cases.json`. In demo mode the button is switched off, because tests against the stand-in would pass by construction. The change log on the Compliance page records what changed, whether it passed and who approved it.

## Demo mode and live agents

| | Demo mode | Live agents |
| --- | --- | --- |
| Turned on by | No API key, or `DEMO_MODE=1` | `ANTHROPIC_API_KEY` set and `DEMO_MODE` unset |
| Intake, analyst, broker email | Built-in stand-in in `src/demo.js`, reading the sample answer key and the rule findings | Claude, with the prompts and schemas in `src/agents/` |
| Rules, authority, decisions, audit record | Real | Real |
| Works on submissions you upload | Only the eight samples and their follow-ups | Any submission |
| Agent tests on the Compliance page | Off | On |
| Cost | Free | About $0.15 a submission (estimate) |

Demo mode exists so reviewers can click through every role for free. It is not a claim about what the model would write: the stand-in's briefs follow the guide outcome by design.

## Run it

Needs Node 20 or later.

```
npm ci
npm run demo                      # demo mode, no key needed: http://localhost:3000
```

For live agents:

```
export ANTHROPIC_API_KEY=...      # or run `ant auth login`, see https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
npm start                         # http://localhost:3000
```

On first start the desk loads the sample submissions and the agents start on them, two at a time. With live agents a file takes about a minute; in demo mode it is instant.

Settings (environment variables):

| Variable | Default | |
| --- | --- | --- |
| `ANTHROPIC_API_KEY` | | Turns on the live agents |
| `DEMO_MODE` | | `1` forces demo mode even with a key |
| `ANTHROPIC_MODEL` | `claude-opus-5-6` | Model for all three agents |
| `AGENT_EFFORT` | `medium` | `low`, `medium` or `high` |
| `AGENT_CONCURRENCY` | `2` | Files processed at once |
| `DATA_DIR` | `./var` | Where submissions, files and the audit log live |
| `BASIC_AUTH` | | `user:password` to put the whole desk behind one login |
| `REPO_URL` | | Link shown on the How it works page |

`npm run samples` regenerates the sample PDFs and spreadsheets from `scripts/sample-data.js`.

## Deploy

**Render (free):** New > Blueprint > this repo. `render.yaml` sets up a free web service in demo mode. The free plan has no disk, so the sample inbox reloads after each restart, and the service sleeps when idle and takes about a minute to wake.

**Render with live agents:** set `ANTHROPIC_API_KEY`, remove `DEMO_MODE`, and for data that survives restarts move to a paid plan with a disk mounted at `DATA_DIR`.

**Anything that runs Docker:** `docker build -t desk . && docker run -p 3000:3000 -e DEMO_MODE=1 desk`, or pass `-e ANTHROPIC_API_KEY=... -v desk-data:/data` for live agents.

## Project layout

```
src/agents/          intake, analyst and broker email agents (prompts and schemas)
src/rules/           appetite, completeness, authority and priority rules
src/pipeline.js      the workflow: what agents do, what people do, what gets recorded
src/store.js         submissions and the hash-chained audit log
src/policySystem.js  stand-in policy system API
src/views/           server-rendered pages
src/evals.js         agent tests
src/demo.js          demo-mode stand-in for the three agents
data/                appetite guide, people, change log
samples/             eight sample broker submissions and two broker follow-ups
scripts/             sample generator
test/                rules, workflow and demo-mode tests
```

All companies, brokers and people in the samples are fictional.
