# A Simple Cozy MCP CRM

A small CRM for people who run more than one business. You tell your AI what happened, it writes it down over [MCP](https://modelcontextprotocol.io), and your projects grow like plants in a pixel art garden. Hosted by you, free, on Cloudflare.

![A garden with trees, bushes and a greenhouse](docs/garden.png)

Reading this in a copy? The original lives at [waifuengineer/cozy-crm](https://github.com/waifuengineer/cozy-crm). Stars go there.

## Why

A CRM usually asks you to stop working and fill in a form, so it is empty by the second week. Here you say it the way you would tell a friend, from your phone or your computer, and your AI does the rest.

- **You talk, it writes.** "Laura wants a kitchen, I quoted her 85 thousand" becomes a client, a project and a quote.
- **All your businesses in one place.** Each one with its currency, its time zone and its people. Someone you invite to one doesn't know that the others exist.
- **You see how it's going at a glance.** What is won grows in the garden, leads wait in the greenhouse, and whatever needs you wilts and gets a "!". Some gnomes look after it, and act out what happened while you were away.
- **It's yours.** The data is in your own Cloudflare account. There is no company in the middle and nothing to subscribe to.

You can tell it things like:

> Sofia wrote to me on Instagram, wants a closet.

> Laura said yes. Half now, half on January 30.

> What do I have today?

> How much comes in fixed every month?

> Show me my garden.

> Invite Ana to the carpentry.

It also comes with two skills, one for using the CRM and one for reviewing your day, for the clients that load [skills over MCP](https://modelcontextprotocol.io/seps/2640-skills-extension).

## Install

You need a free [Cloudflare](https://dash.cloudflare.com/sign-up) account. Then pick one way.

### With one button

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/waifuengineer/cozy-crm)

For this one you also need a GitHub or GitLab account. The button copies this repo there, creates the database and asks for your **username** and **password**. Use at least 12 characters, like four random words joined with dashes.

Keep **Create private Git repository** checked if you want your copy to be private.

### By hand

You need [Node.js](https://nodejs.org) 22.19 or newer.

```sh
git clone https://github.com/waifuengineer/cozy-crm.git
cd cozy-crm
npm install
npx wrangler login
npm run deploy
npx wrangler secret put ADMIN_USER
npx wrangler secret put ADMIN_PASSWORD
```

`npm run deploy` creates the database and prints your address. The last two commands ask for your username and password, and until you set them nobody can get in.

### Check that it works

Open your address in a browser, something like `https://cozy-crm.your-name.workers.dev`, and log in. You will see an empty garden and the address to connect your AI, which ends in `/mcp`.

## Connect your AI

### Claude (web, desktop and phone)

1. Go to **Customize > Connectors** and choose **Add custom connector**. You do this once, on the web or the desktop app, and it also shows up on your phone.
2. Paste your address, with `/mcp` at the end.
3. Connect, and log in on the page that opens.

### Claude Code

```sh
claude mcp add --transport http --scope user cozy-crm https://cozy-crm.your-name.workers.dev/mcp
```

Then run `/mcp` inside Claude Code, choose **cozy-crm** and log in.

### Anything else

Any client that speaks MCP over HTTP and can open a browser to log in works with the address.

## Start

Tell your AI about your first business: its name, its currency and your city. Then tell it about a client. That's all.

**The garden** is at your address, with the same username and password. On a phone, use **Add to home screen** in the browser menu and it opens like an app. In the apps that support [MCP Apps](https://modelcontextprotocol.io/extensions/apps/overview) you can also ask for it in the chat.

**Someone else.** Say "invite Ana to the carpentry". You get a code to pass on. Ana connects the same address, or opens it in a browser, chooses **I have an invitation** and picks a username and password. Ana will see that business and nothing else. All the clients are shared, but not what others do with them.

**Files.** The CRM keeps links, not files. Give each business a shared folder in Google Drive, Dropbox or similar, tell your AI its link, and put the files there.

## Update

Your copy doesn't change by itself. Updating only changes the code: your data stays in the database.

### If you used the button

Cloudflare leaves GitHub Actions out of the copy it makes, so you add the update button once:

1. Open this README **in your own copy**, click [Add the update button](../../new/main?filename=.github/workflows/update.yml&value=name%3A%20Update%20Cozy%20CRM%0Aon%3A%20workflow_dispatch%0Apermissions%3A%0A%20%20contents%3A%20write%0Ajobs%3A%0A%20%20update%3A%0A%20%20%20%20if%3A%20github.repository%20%21%3D%20%27waifuengineer%2Fcozy-crm%27%0A%20%20%20%20runs-on%3A%20ubuntu-latest%0A%20%20%20%20steps%3A%0A%20%20%20%20%20%20-%20uses%3A%20actions%2Fcheckout%40v5%0A%20%20%20%20%20%20%20%20with%3A%0A%20%20%20%20%20%20%20%20%20%20fetch-depth%3A%200%0A%20%20%20%20%20%20-%20run%3A%20%7C%0A%20%20%20%20%20%20%20%20%20%20git%20fetch%20https%3A%2F%2Fgithub.com%2Fwaifuengineer%2Fcozy-crm.git%20main%0A%20%20%20%20%20%20%20%20%20%20git%20show%20FETCH_HEAD%3Aupdate.sh%20%3E%20..%2Fupdate.sh%0A%20%20%20%20%20%20%20%20%20%20bash%20..%2Fupdate.sh%0A%20%20%20%20%20%20%20%20%20%20git%20push%0A), and then **Commit changes**.
2. From then on, go to **Actions > Update Cozy CRM > Run workflow**. Cloudflare deploys the new version when it finishes.

If you changed the same part of a file that the update changes, it stops, tells you which file, and leaves your copy as it was.

No GitHub Actions, or your copy is on GitLab? Run this inside a clone of your copy, and it does the same:

```sh
git fetch https://github.com/waifuengineer/cozy-crm.git main
git show FETCH_HEAD:update.sh | bash
git push
```

### If you installed it by hand

```sh
git pull --autostash
npm install
npm run deploy
```

## Good to know

The commands here run inside a copy of the repo, after `npm install` and `npx wrangler login`. If you used the button, clone the copy it made in your account.

- **Forgot your password?** The owner sets a new one with `npx wrangler secret put ADMIN_PASSWORD`, or in the Cloudflare dashboard under the Worker's **Settings > Variables and Secrets**. Everyone else asks the owner for a new code.
- **Did the AI save something wrong?** Tell it. Archiving can be undone, and payments are voided and not deleted. For a real mess, Cloudflare can take the whole database back to any minute of the last 7 days: `npx wrangler d1 time-travel restore DB --timestamp=2026-01-31T10:00:00Z`. Everything saved after that moment is lost.
- **Want a copy of everything?** `npx wrangler d1 export DB --remote --output=crm.sql`
- **How much is free?** On Cloudflare's free plan, 100,000 requests a day and 500 MB of data. A few people won't get near that.

## Development

```sh
cp .dev.vars.example .dev.vars   # and write a username and a password in it
npm run dev                      # http://localhost:8787
npm test
```

[SPEC.md](SPEC.md) explains how it works and what was left out on purpose.

## License

[Beerware](LICENSE). Do whatever you want with it. If it's useful to you, [buy me a beer](https://ko-fi.com/waifu_engineer). The fonts have [their own license](public/fonts/LICENSE.txt).
