# Cozy CRM spec

A simple CRM for people with several businesses. You tell your AI, the AI writes it down over MCP, and your projects grow like plants in a pixel art garden. Each person hosts their own, on Cloudflare's free plan.

## Pieces

| Piece | Job |
| --- | --- |
| Cloudflare Worker (TypeScript) | Serves the MCP at `/mcp`, the login and the garden page |
| D1 (SQLite) | All the data |
| KV | Sessions of connected apps. The OAuth library needs it |
| Static files (`public/`) | The drawing, the fonts and the icons. Cloudflare serves them without calling the Worker |

One MCP for all the businesses. One owner per deployment, who writes a username and a password when installing.

## Who sees what

There are no fine-grained permissions. A user sees everything, or sees one or several businesses.

| Thing | Who sees it |
| --- | --- |
| Clients | Everyone |
| Notes and documents of only a client | Everyone |
| Projects and everything in them | Whoever sees their business |

- Inside a business, everyone can do the same.
- Only someone who sees everything can create businesses, invite and remove people. They also see the businesses created later.
- Anyone can open a client, but only sees the projects of their own businesses. The answers never hint that there are others.
- The business a project is in now is what counts, so moving it takes its history along.

The filter is in one place: `src/access.ts` works out the businesses on every request, and every read or change of a project goes through `loadProjects` or `seesProject` in `src/projects.ts`. `test/access.test.js` tries every tool against a business the person doesn't see.

## Login

- The owner's username and password are secrets of the Worker. Everyone else comes in with an invitation: a code that works once and lasts 7 days, for one or several businesses or for everything.
- Passwords never go through the chat, or to the server. The browser runs PBKDF2 (600,000 rounds) and sends the result, because the free plan gives 10 ms of CPU per request. The server keeps a SHA-256 of that. For the owner, the browser also sends a hash that the server can repeat from the secret.
- Someone who forgets their password gets a new code. The owner changes theirs in Cloudflare.
- Removing someone closes their sessions right away. Taking away their last business closes the account, because clients are for everyone.
- After 10 failed logins in 15 minutes, that address waits.

## Data

| Thing | What it holds | Rules |
| --- | --- | --- |
| User | name, password hash, if they see everything, last visit to the garden | |
| Business | name, currency, time zone, link to its folder, sizes of its plants | Linked to the users who see it |
| Invitation | code, businesses, expiry | Works once |
| Client | name, company, phone, email, source, who referred them, anything else | A person, shared by all the businesses |
| Project | name, who is in charge | Belongs to a business. Has none, one or several clients |
| Stage | name, status, quoted amount, dates, reason if lost | Belongs to a project |
| Charge | amount, frequency, start, end | Belongs to a stage |
| Payment | amount, date | Goes to a charge, or to the project if it is an advance. It is voided with a reason, never deleted |
| Note | text | Of a client, a project or both |
| To-do | what, date, if it is done | In a project. With a client it is a follow-up |
| Document | title, link | Of a client, a project or both |
| Log | who changed what and when | Written by itself, together with each change |

A stage goes through `lead`, `qualified`, `proposal`, `negotiation`, and ends `won` or `lost`. A won one can be `cancelled` later. A lead is a project with its first stage in `lead`, so there is nothing to convert.

Nothing is deleted. Archiving hides, and can be undone. Archiving a client doesn't archive its projects.

## Money

A stage can have several charges: once, every fortnight, every month, every 2 months or every 3, with or without an end. All of it is worked out from those lines in `src/billing.ts` and `src/worth.ts`, which are only math on days and cents.

| Number | How it is worked out |
| --- | --- |
| Fixed income | Recurring charges of won stages, taken to a month |
| Income of the month | Everything due that month |
| Potential | What was quoted in open stages, without weighing it. If nothing was quoted, a year of its charges |
| Late | What was due before today, minus what was paid |

- Each business has its currency. Totals are shown for each one and never converted.
- Each business has its time zone, which decides what "today" and "late" mean.
- A fortnight is twice a month: the 1st and the 16th, or the 15th and the last day.
- A charge on the 31st goes to the last day of shorter months, and comes back to the 31st.
- Changing the amount closes a line and opens another one, so the months that passed stay as they were.
- `installments` marks one price paid in parts. It isn't fixed income, and it is a bush and not a tree.
- Payments cover the oldest charge first.
- Cancelling a stage ends its charges that day. What was already due is still owed.

## Tools

| Tool | What it does |
| --- | --- |
| `search` | Finds clients, projects, notes and documents |
| `open_record` | Everything about a client or a project |
| `summary` | The agenda of today, money, pipeline, what changed, or the list of businesses and people |
| `save_record` | Creates or changes a client, a project or both at once |
| `save_stage` | Creates a stage or moves it along |
| `save_charge` | Creates a charge, changes its amount or ends it |
| `record_payment` | Records a payment or voids it |
| `annotate` | Saves a note, a to-do, a follow-up or a document. Also completes or moves to-dos |
| `archive` | Archives or restores |
| `save_business` | Creates or changes a business and its folder |
| `invite` | Invites someone or gives them more businesses |
| `remove_user` | Takes someone out of a business or of the whole CRM |
| `view_garden` | Opens the garden in the chat |

There are also `garden_data` and `garden_clients`, that only the garden calls.

- If you see only one business, nobody asks which one.
- A client with the phone or email of another one isn't saved until the user says that it is someone else.
- Archiving something with active charges or payments returns a warning first.

## The garden

It is for looking, not for typing. It opens on its own page, at the address of the CRM, and inside the chat as an [MCP App](https://modelcontextprotocol.io/extensions/apps/overview), with the same code.

| What you see | What it means |
| --- | --- |
| A pot in the greenhouse | A project that isn't won yet |
| A tree | It has a recurring charge |
| A bush | One payment, or one price in parts |
| The seed machine | All the clients, planted or not. Tap it to see them |
| Its size, 4 of them | What it brings in the next 12 months, or in its last 12 if it ends before |
| Wilted, with a ! | A to-do, a follow-up or a payment is late |
| Autumn | A month or less of charges left, and no new stage |
| Winter | Nothing left to charge |
| A dry trunk | It was won, and it was cancelled |

- A lost lead leaves the greenhouse. A dry trunk leaves after 30 days. A plant in winter leaves after 60 days, if nothing is late, and counts as finished. It turns green again if a new stage is won.
- The sizes start at about 1,500, 6,000 and 20,000 dollars, taken roughly to the currency of the business. Each business can set its own.
- "While you were away" tells what happened since your last visit to the page: what was saved, what grew, and what only needed time to pass.
- Everything is worked out when it opens. There are no background jobs and no live connection.

There are no image files. `public/pixels.js` is a small renderer for isometric pixel art, `public/scene.js` builds the garden and the greenhouse with it, `public/clients.js` is the list of clients, and `public/garden.js` is the page around them.

### The seed machine

It stands next to the greenhouse and inside it, and both open the same list. Each packet behind the glass is a client with nothing planted now, up to 12.

- The list has the name, the company and where the client stands: lead, won, finished, lost or cancelled, or with no project. It can show only one of these, and someone with several projects can be in several. This is where what was lost can still be seen. The search looks in the name, the company, the phone and the email, without minding accents.
- "Unplanted seeds" are the clients with no pot and no plant, the ones without news for the longest first.
- The card of a client has links to write on WhatsApp, call and email, the next follow-up, the projects, what is owed, the last note, and who recommended them. WhatsApp needs the code of the country. If the phone doesn't have it, it is worked out from the time zone of the business, and without a clear answer there is no link.
- Everyone sees every client, but the projects, the money, the notes and even the day of the last news only count the businesses the person sees.
- The list is only asked for when someone opens the machine, and the search runs in the browser. The database writes it as JSON, so 10,000 clients cost little CPU. That is also the most it sends.

### The gnomes

Small ones, with a pointed red hat. They only live on the screen, in `public/gnomes.js`: they go by what the garden already knows, and never change anything.

- **Every day** they water what is green, and first what is charged within a week. They rake what is in autumn, shovel the snow in winter and worry next to what is late. In between they walk around, sit, nap or go into the greenhouse.
- **While you were away** they act out what happened, one thing at a time. The plant looks as it was until a gnome gets there. When there are new contacts, a gnome opens the seed machine and refills it. When one becomes a lead, a gnome buys that seed and plants it in a pot. What is won comes out of the greenhouse. Everything is planted small, watered, and then it grows. What grew is watered first too. A payment is a coin, what finished goes to the harvest in a crate, and the pot of what was lost is taken out.
- To know what grew, the page saves how big each plant was on your last visit.
- For who asked their device for less movement, they stand still.

## Documents

Files live in Google Drive, Dropbox or similar, and the CRM keeps the link. Each business has one shared folder, so what is uploaded there can be opened by its people. The CRM never touches Drive: the skill tells the AI what to do.

## Skills

Served through the MCP Skills extension. Not every client loads them, so the tools must work without them.

- `using-the-crm`: where each thing goes, when to ask, and what to do with documents.
- `daily-review`: what is late, what is for today and what to propose.

## Updates

A copy made by the deploy button has no history in common with this repo, so it can't pull. `update.sh` finds the version the copy looks like, and applies everything that changed since then as one commit. It keeps the copy's own changes, and stops without touching anything when both changed the same part.

## Left out on purpose

- Reading email or WhatsApp.
- Storing files.
- Fine-grained permissions.
- Importing contacts.
- Typing or editing in the garden, and a garden in real time.
