# A Simple Cozy MCP CRM

A small CRM for people who run more than one business. You tell your AI what happened, it writes it down over [MCP](https://modelcontextprotocol.io), and your projects grow like plants in a pixel art garden. Hosted by you, free, on Cloudflare.

Reading this in a copy? The original lives at [waifuengineer/cozy-crm](https://github.com/waifuengineer/cozy-crm). Stars go there.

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

## License

[Beerware](LICENSE). Do whatever you want with it. If it's useful to you, [buy me a beer](https://ko-fi.com/waifu_engineer). The fonts have [their own license](public/fonts/LICENSE.txt).
