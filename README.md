# 🎰 GambleFriends: The Prophecy Machine

A slot machine for predicting when your friend will **finally hop on**.

**▶ Play it: <https://hotpocket1177.github.io/gamblefriends/>**

Type a friend's name, **pick the game you want them to hop on**, guess how long it'll take, and pull the lever.
The reels are full of game logos, and your chosen game is the jackpot symbol. Land **three of it** and the prophecy
comes true: your friend *will* hop on that game within your timeframe. Anything else and nothing happens.

> Made purely for fun within our friend group. No real money, no accounts, no tracking.
> Everything stays in your own browser.

---

## Features

- **The machine**: three animated reels with a wind-up kick, motion blur, mechanical bounce on stop,
  a long "tease" spin on the last reel when the first two match, screen shake, and particle effects plus a jingle on a win.
- **You pick the target game**: it becomes the jackpot symbol and is always on the reels. The other games are decoys.
- **Rigged, but only a bit**: like a real slot machine, the outcome is decided before the reels move (see [Odds](#odds)).
- **151 games** in 9 categories: popular multiplayer, shooters, party/co-op, survival & sandbox, indie,
  story/RPG, strategy & cards, gacha/mobile, and Nintendo & sports. Search, select all/none per category, saved between visits.
- **Tutorial** on your first visit (with a *Skip* button), and a *Show tutorial* button to replay it.
- **Prophecy log** of every spin, with a deadline for each confirmed prophecy.
- Sound effects made in code (no audio files) with a mute toggle; **Space** spins, **Enter** in a text box spins.
- **Phone-friendly**: fits any screen width, touch controls, no zoom-in on text fields, a compact landscape mode where the
  reels and PLAY fit on one screen, and a short vibration on reel stops and jackpots (Android).

## How to play

1. **Step 1**: type your friend's name. The WANTED poster puts them up as the 🎯 target.
2. **Pick the game** they must hop on: click the machine's **JACKPOT GAME** screen for a gallery of every game,
   roll the 🎲 for a random one, or hit 🎯 next to any game in the list.
3. **Step 2**: guess how long until they hop on (minutes, hours, days or weeks).
4. **Step 3** (optional): tick which other games spin on the reels as decoys.
5. Pull the lever, press **PLAY** or hit **Space**. Three of your game on the line means **PROPHECY CONFIRMED**:
   the poster gets stamped, and the reward is bragging rights.

## Run it locally

No build step and no dependencies. Either:

- double-click `index.html`, **or**
- serve the folder (recommended): `python -m http.server 8000`, then open <http://localhost:8000>

## Deploy to GitHub Pages

1. Push this repo to GitHub.
2. Open **Settings → Pages**.
3. Under *Build and deployment*, choose **Deploy from a branch**, branch `main`, folder `/ (root)`.
4. After a minute the site is live at <https://hotpocket1177.github.io/gamblefriends/>. Every push to `main` updates it.

## Odds

Real odds of three of your target game with *N* games would be 1/N² (under 1% with 12 games), which is no fun.
So, like a real machine's RNG, the result is chosen first and the reels are animated to match it:

```
win chance = clamp(1.0 / N, 3%, 15%) × 0.85
```

| Games on the reels | Odds shown on the page | Real odds | About one jackpot every… |
|---|---|---|---|
| 5 | 15.0% | 12.8% | 8 spins |
| 12 (default) | 8.3% | 7.1% | 14 spins |
| 20 | 5.0% | 4.3% | 24 spins |
| 34+ | 3.0% | 2.6% | 40 spins |

Hard, but never more than a couple of minutes of pulling the lever.

The **×0.85 is the rig**: the page shows the fair odds, but the machine pays out a bit less often.
On top of that, **40% of losses are staged near misses**: the first two reels land on your game, the third
spins extra long, then stops with your game *just* above or below the line. The target game also flashes past
on the spinning reels more often than chance would allow. Three of any *other* game never lands.

All of these numbers are in the `RIG` object at the top of [`js/app.js`](js/app.js).

## Adding or changing games

Games live in [`js/games.js`](js/games.js). Each entry looks like:

```js
{ "id": "lethal", "name": "Lethal Company", "cat": "party", "steam": 1966720,
  "img": ["https://shared.akamai.steamstatic.com/.../header.jpg", "https://cdn.cloudflare.steamstatic.com/steam/apps/1966720/header.jpg"] }
```

- **Steam games**: use the store's header image. The first URL is the current art and the second is a fallback.
- **Other games**: put an image in `assets/logos/` and use `"img": ["assets/logos/mygame.png"], "logo": true`
  (`logo: true` fits the image inside the tile on a dark background instead of cropping it).
- `"img": []` shows the game as a coloured text tile. This currently applies to Roblox, GeoGuessr,
  Old School RuneScape, Honkai: Star Rail, Wuthering Waves and Pokémon Go.
- `GF_DEFAULT_SELECTION` at the bottom of the file sets which games are ticked for first-time visitors.

## Project layout

```
index.html              the Prophecy Machine
css/core.css            reel mechanics, tutorial overlay, picker + gallery layout
css/theme97.css         the Homepage '97 look and the 1958 diner machine
js/app.js               engine: reels, odds, target game, sound, particles, picker, log, tutorial
js/games.js             the game catalogue
assets/logos/           logos for games that aren't on Steam
```

## Credits

Game names, logos and artwork belong to their respective owners. Steam header images are loaded from
Steam's public CDN, and the other logos and covers come from Wikipedia / Wikimedia Commons. This is a
non-commercial project made for fun among friends.

## License

[MIT](LICENSE)
