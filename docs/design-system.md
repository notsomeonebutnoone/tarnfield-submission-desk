# Design system

The desk is a tool people sit in all day beside the policy system, so it is dark, dense and quiet. Each rule has its reason and the date it was set.

## Colour
- Every colour is a token in `:root` of `public/styles.css`; components never use hex values. Reason: one place to change the theme, and print can swap the tokens. (2027-01-01)
- Palette first (`--gray-1` to `--gray-11`, four hues), then purpose names (`--bg`, `--surface`, `--line`, `--text`, `--muted`, `--accent`). Components use purpose names only. (2027-01-01)
- One accent, violet, and it is used only on the primary button. Everything else is greyscale. Reason: each screen has one thing to do next, and the eye should find it first. (2027-01-01)
- Status colour (green, red, amber, blue) appears only on chips, callouts and timeline dots, never on text blocks or backgrounds. (2027-01-01)
- Chips are a tinted fill, a 1px border of the same hue and light text. Reason: readable on dark without shouting. (2027-01-01)

## Layout
- Sidebar navigation grouped into Work and Oversight, with a count of files waiting on the signed-in person. Reason: an assistant or underwriter should see their backlog from any page. (2027-01-01)
- The person picker sits at the bottom of the sidebar. In production it becomes single sign-on. (2027-01-01)
- Group with space and surfaces, not lines. Hairlines only separate rows and stat cells. (2027-01-01)
- Queue rows are 43px with sentence-case, muted column headers. Reason: dense enough to see a day's work, calm enough to scan. (2027-01-01)

## Type and numbers
- Geist for UI, Geist Mono for rule ids and codes. 14px base. (2027-01-01)
- All money, counts and scores use tabular figures and are right-aligned. Reason: underwriters compare values down a column. (2027-01-01)
- Headings tighten by -0.02em and use `text-wrap: balance`. (2027-01-01)

## Motion
- Only hover and press feedback: 150ms, `cubic-bezier(0.23, 1, 0.32, 1)`, buttons press to 0.96. Nothing animates on its own except the "agents working" spinner, and reduced motion turns that off. (2027-01-01)

## Icons
- Lucide only (`lucide-static`), never drawn by hand. (2026-12-30)

## Slides (`/present`)
- Monochrome and square: paper `#efefef`, ink `#232323`, dark first and last slides, one green dot on the kicker. Reason: the slides are for a client audience, not daily use, so they use the brand register rather than the product one. (2027-01-01)
