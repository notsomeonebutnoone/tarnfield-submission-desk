# Presentation script (about 9 minutes)

Audience: Chief Underwriting Officer, Compliance lead, two underwriters. Slides are at `/present` in the running app; the demo is the live desk.

## 0:00 Opening (slide 1, 30s)

Brokers send you about 1,200 submissions a month and send the same ones to other carriers. Today the first answer takes three working days. I built a desk where agents prepare every submission the minute it arrives and your people make every decision. I'll show you what it does for an assistant, for an underwriter and for compliance.

## 0:30 Today (slide 2, 45s)

Nine assistants spend about 45 minutes a file reading the application, the SOV and the loss runs, keying it, checking the guide and chasing the broker. Big schedules take half a day. Four in ten arrive incomplete, usually missing loss runs or building details, and you find out only when someone opens the file. Files are worked oldest first, so a renewal starting next week can sit behind one starting in March.

## 1:15 What changes (slides 3 and 4, 60s)

Three agents and a rules engine. The intake agent reads everything and fills in every field, with the line it came from. The appetite rules are plain code from your guide, so they give the same answer every time and an auditor can trace each one. The analyst agent writes the brief and a recommendation. The broker email agent drafts the request for what's missing. Assistants check, underwriters decide. The agents never quote, decline or refer.

## 2:15 Demo: the assistant (3 min)

Switch to the desk as Priya.

- The queue is sorted by start date, broker and time waiting, which is what your underwriters asked for.
- Open **Delmar Print Works**. Hover a year built or a value: there's the line in the SOV it came from. The broker's claims in the email are marked unverified when nothing backs them up.
- The appetite check: every finding has a rule id. Authority is underwriter, $8.4M.
- Confirm intake. The record goes to the policy system through its API. Show it on the Policy system page.
- Open **Kestrel Auto Body**. No loss runs, sprinkler status unknown at Pflugerville. The request to the broker is already drafted and specific. Send it. That's the same-day first response, on a file that would otherwise wait three days before anyone noticed.
- Add the broker's reply and let the agents reassess. It comes back complete.

## 5:15 Demo: the underwriter (2 min)

Switch to Marcus.

- **Delmar**: the brief, the reasons and terms to consider. Quote, one sentence of rationale. Done in two minutes.
- **Harbor Ridge Cold Storage**: $23.5M, ammonia, a $362K loss. Quote is greyed out, and it says why. Refer to a senior.
- Switch to Elena. She sees which way the analyst leans. If she decides differently, the desk asks her to say why. That's what makes overrides reviewable later.
- **Gulf Breeze**, Florida property: decline in a minute, and the decline note to the broker is drafted.

## 7:15 Demo: compliance (1 min 15s)

Switch to Grace.

- Open the Harbor Ridge record: documents with fingerprints, corrections, each agent run with prompt and model versions, the recommendation, who decided at each step and why.
- The audit chain is verified. Every event carries the hash of the one before, so a changed record shows.
- Agent tests: eight labelled submissions, run through the real agents. The change log shows what changed and who approved it. That answers how agents are tested, who approves changes and how a decision is explained.

## 8:30 Value and pilot (slides 6 and 7, 30s)

About 740 assistant hours a month back, same-day first responses on complete files, and about 15 cents of agent cost per submission. For a pilot: load the real guide and the policy system's field list, run the test set on a few hundred past files, then two assistants and three underwriters use it beside today's process for three weeks before rollout.

## Recording checklist

- Run on the deployed link so the URLs match the submission.
- Reset to the samples before recording if you've clicked around: stop the app, delete the data folder, start again, and wait for the eight files to finish (about four minutes).
- Keep it under ten minutes. The demo sections are the part to protect if you need to cut.
