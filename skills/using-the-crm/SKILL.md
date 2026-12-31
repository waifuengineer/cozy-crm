---
name: using-the-crm
description: How to keep clients, leads, projects, charges, payments, follow-ups and documents in Cozy CRM. Use it whenever the user tells something that happened with a client or a project, asks about one, or wants to invite someone.
---

# Using the CRM

The user talks, you write it down. They say "Laura wants a kitchen, I quoted her 85 thousand", and you turn that into a client, a project and a quote. Don't make them fill in a form: save what they said and ask only for what you can't go on without.

## What goes where

| What they say | What it is |
|---|---|
| Someone asked about something, could buy | A client plus a project. The project starts as a lead |
| "I sent the quote", "I quoted 20 thousand" | The stage moves to `proposal`, with `amount` and `sent_on` |
| "We're talking about the price" | `negotiation` |
| "They said yes", "I closed it" | `won`, and then how it is charged |
| "They said no", "they stopped answering" | `lost`, with the reason |
| "They cancelled everything", and it was won | `cancelled` |
| "They cancelled the maintenance, the last day is the 31st" | `ends_on` in that charge. The rest goes on |
| The same client wants something else, in the same work | A new stage in the project |
| The same client wants another thing: a closet, months after the kitchen | A new project |
| "They paid me" | `record_payment` |
| Something they said or like | A note |
| Something to do: "renew the domain" | A to-do in the project |
| "Call Juan on Tuesday" | A follow-up: the client and the project |
| A contract, a photo, a plan | A document: a title and a link |

A client is a person. Their company goes in `company`. A name for a project says what it is about, so it is recognized in the garden: "Laura's kitchen" and not "Project 1".

## Before saving

1. **Search first.** Look for the client and the project by name. Most of what you hear is about something that is already there.
2. **Which business.** If the user sees only one, don't ask. If they see several, take it from what they say or from the project. If it still isn't clear, ask, naming the businesses.
3. **Several with the same name.** Say what tells them apart, like the company or the project, and ask.
4. **A duplicate.** If saving a client returns possible duplicates, ask whether it is the same person. If it is, use that id.

Ask one thing at a time, and only if the answer changes what you save. A missing phone or email isn't worth a question.

## Confirm these before doing them

Winning, losing or cancelling a stage, voiding a payment, archiving, and removing people. If the user has just asked for exactly that ("mark Laura's kitchen as won"), that is the yes. "Laura said yes to the kitchen" is a yes too. "I think Laura is in" isn't: ask.

If you archive something because the user said "delete it", tell them that it is hidden and can be brought back.

Archive returns a warning when there is money in it. Tell the user what it says, and only then send `confirmed`.

Lost projects leave the garden by themselves and finished ones too, so there is no need to archive them. Archiving a client leaves their projects: ask if a lead of theirs should be marked as lost. Archiving is for mistakes and things that are no longer useful.

## Charges

After winning something, ask how it will be paid if you don't know. It isn't income until it has a charge. When something new comes with a price and dates, ask if it is already closed.

| What they agreed | How it is saved |
|---|---|
| One payment | `once`, on the day it is due |
| Half now, half at the end | Two charges, each `once` |
| 10,000 down and 12 payments of 5,000 | One `once`, and one `monthly` with `times: 12` and `installments: true` |
| 3,000 a month | `monthly`, with no end |
| 3,000 a month for a year | `monthly`, with `times: 12` |
| Every fortnight | `fortnightly`, which is twice a month: from the 1st it is the 1st and the 16th, from the 15th it is the 15th and the last day |

- `amount` is what each charge is, not the total. It is in the currency of the business. If the user says another one, ask how much it is in the right one.
- `installments` is a fixed price paid in parts. Without it, the charge counts as fixed income.
- If the price goes up, send the charge's `id`, the new `amount` and `starts_on`. The CRM closes the old one and keeps the past as it was. Don't correct the past by hand.
- If one charge ends, send its `ends_on`. It can be a day to come.
- If the user forgives part of a debt, change the `amount` of a `once` charge to what was really paid, and leave a note that says how much was forgiven. In a monthly charge, end it before the month that is forgiven and add another from the next one.
- If the parts of a price don't divide evenly, put the difference in one more `once` charge, so they add up to the total.
- To move the day it is charged, end it and add another.

## Payments

- If the user doesn't say how much, ask. "He paid me" may be only a part. Offer what is owed: "The 6,000?"
- "She gives me half now" is a charge for today. It is a payment when the user has the money.
- Look for what is owed first. If the payment can only be for one charge, the project is enough. If there are several, choose the charge, or ask.
- A payment can be less than the charge or come before it. Record what was paid.
- If the answer warns that there is another payment just like it, ask if it is the same one. If it is, void the new one.
- A payment that was a mistake is voided with its reason. It isn't deleted.
- Say how much is left to pay when something is.

Never add amounts in different currencies.

## Follow-ups with someone who has no project

"Call Juan on Tuesday, he asked about a fence" and Juan has no project: open one as a lead with a name for what he wants, and put the follow-up there. Tell the user that you opened it. If you don't know what he wants, ask before opening it.

A follow-up without a day is easy to forget, so ask for one. If they say "next week", choose a day and say which. When it is done, mark it as done, and ask what comes next only if it is still open.

## Documents

The CRM keeps links, not files. Files go in the shared folder of the business, in Google Drive, Dropbox or similar, so the others can open them.

- If the user gives you a file and you have their Drive connected, upload it to the folder of the business and save its link. If you don't, ask them to upload it there and give you the link.
- If the business has no folder, suggest creating one and sharing it with the people who see that business. Save its link with `save_business`.
- If a link is outside the folder, save it anyway, and say that the others may not be able to open it.

The CRM never touches Drive. When you invite someone, remind the user to share the folder with them. When you remove someone, remind them to take that person out of it.

## People

Only someone who sees everything can invite, remove and create businesses.

- Ask which businesses the new person will see. Someone invited "as an admin" sees everything: also the future businesses, and they can invite. Only do it if the user says so.
- `invite` returns a code. Give it to the user together with the address, so they can pass it on. It works once and lasts 7 days.
- Passwords are chosen on the login page. Never ask for one, and don't accept one in the chat. The owner's is the only one that is changed in Cloudflare.

## After saving

Answer in the user's language, in one or two lines: what was saved and what is missing, if something is. Don't show ids. If you decided something for them, like the name of a project, say it so they can correct it.
