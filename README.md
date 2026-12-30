# Porslin

Recipes, meal planning and shopping lists for the family, on your own server.

![Recipes, a shopping list, and a week plan in dark mode](docs/screenshot.png)

- Recipes with photos and tags. Type them in or fetch them from a link. Change the number of portions and the amounts follow.
- Cross off ingredients and steps while you cook, and keep the phone's screen on.
- Cooking mode: one step at a time in big text, with the ingredients it needs and a timer.
- One week plan for the whole family. Choose how many portions you need and add a whole week to a shopping list. The same ingredients are added together.
- Private or shared shopping lists, sorted by shop section, with suggestions while you type. Removed something by mistake? Undo it.
- See about what a recipe, a week and a shopping list cost. Type in a price once and it is remembered, also for other amounts. If you shop in several places, compare them. The admin picks the currency, or turns prices off.
- Recipes, lists and the week open without signal. Changes to lists are sent when you're back online.
- Print the week, a recipe or a list.
- Download all recipes as a zip file.
- English, Swedish and Norwegian, and [easy to translate](public/languages/README.md).

See the [roadmap](ROADMAP.md) for what comes next.

## Getting started

You need [Node.js](https://nodejs.org) 24.15 or newer. There is nothing to install or build.

```sh
git clone https://github.com/VikkarDev/Porslin.git
cd Porslin
npm start
```

Open http://localhost:3210. The first time, the log shows a code that you need to create the admin account. The admin can then add the rest of the family under Account.

On phones, add the page to the home screen. Phones only allow offline use and keeping the screen on over https, so put the server behind a reverse proxy or a tunnel.

### With Docker

There is a ready-made image for ordinary computers and for ARM, such as a Raspberry Pi. You only need [compose.yaml](compose.yaml). Make the data folder before you start, so that it belongs to you.

```sh
mkdir -p porslin/data
cd porslin
curl -O https://raw.githubusercontent.com/VikkarDev/Porslin/main/compose.yaml
docker compose up -d
docker compose logs
```

If the log says "unable to open database file", set `PUID` and `PGID` in `.env` to the user that owns the data folder.

## Settings

Copy [example.env](example.env) to `.env`, change what you need and restart the server. With Docker, run `docker compose up -d` instead.

| Name | Default | |
| --- | --- | --- |
| `PORT` | `3210` | |
| `HOST` | `127.0.0.1` | Use `0.0.0.0` to reach it from other devices |
| `DATA_DIR` | `data` | The database and photos |
| `IP_HEADER` | | Behind a proxy: the header with the visitor's address, for example `cf-connecting-ip` for Cloudflare or `x-forwarded-for` |
| `PASSWORD_MIN` | `12` | The shortest password allowed, from 8 to 64 characters |

If the server can be reached from the internet, use https and set `IP_HEADER`. Without it, wrong passwords from one visitor lock the login for everyone. Only set it if visitors can't get past the proxy. The proxy also has to pass on `Host` and `X-Forwarded-Proto`.

## Backups and updates

Everything is stored in the data folder. Every day a zip file with the database and photos is saved in `data/backups`, and the last 14 are kept. Copy them to another disk too.

To restore one, stop the server, rename `data`, make a new `data` folder and unpack the zip into it.

New versions are listed under [Releases](https://github.com/VikkarDev/Porslin/releases). To update, get the new files with `git pull` and restart. With Docker, change the version number in `compose.yaml` and run `docker compose up -d`. The database is copied to `data/backups` before an update changes it. An older version won't open a database from a newer one, so to go back, also restore a backup from before the update.

## Forgot the admin password?

Run this on the server. It works while Porslin is running.

```sh
npm run reset-admin
# or with Docker
docker exec porslin node src/reset-admin.js
```

It logs the admin out everywhere and shows a new password. If the login says there were too many tries, wait 15 minutes or restart the server.

## Development

Plain JavaScript without dependencies. The server is in `src/`, the web page in `public/`. Restart the server after a change.

```sh
npm test
```

## License

[MIT](LICENSE). The font is [Outfit](https://github.com/Outfitio/Outfit-Fonts), under the [SIL Open Font License](public/fonts/outfit-license.txt).

## AI disclaimer

This app is AI coded, but human reviewed before it is pushed.
