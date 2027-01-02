# CyanideX mod site

This is the site for my Cyberpunk 2077 mods. It lists every mod with its version and what it needs, shows which ones are ready for the current patch, and has a few setups I run, in install order.

It's a static Astro site that I build and publish from my PC. Every publish pulls fresh versions and stats from Nexus, so there's nothing to keep in sync by hand.

## Running it

```
npm install
npm run fetch    # mods from Nexus and CurseForge, the game version from GOG, header images
npm run dev      # local copy at http://localhost:4321
npm run build    # the finished site in dist/
npm run publish  # fetch, build and push it live
```

Run `fetch` once before anything else. What it downloads lives in `src/data/gen/` and `src/assets/mods/`, and git ignores both.

My Minecraft mods and packs have their own site in `minecraft/`, which goes live at `/minecraft/`. It has its own README, and `build` and `publish` do both sites. If either one fails to build, nothing goes out.

## The files I actually edit

- `data/status.json` holds my calls on each mod, any notes, the patch alert, and which hotfixes count as breaking. The admin writes it, but it's plain JSON if I ever need to fix something by hand.
- `data/site.json` has my Nexus profile, the social links and the loadouts. Its `hidden` list keeps mods I've hidden on Nexus on the site (Nexus still gives their details by id), with the last version I released, since Nexus's can be out of date.
- `data/faq.json` has every answer on the Help page. `top` picks the ones in the FAQs, in order. Each mod has a `slug` and each answer an `id`, and those make its link: `/help/#nova-city` for a mod, `/help/#nova-city/uninstall` for one answer. Topics work too, like `/help/#uninstall`. Opening an answer puts its link in the address bar. Don't change a slug or id once it's been shared, or old links stop working.
- The taglines use Clattering, which I can't ship with the site, so they go out as SVG outlines. To change one, edit the phrase in `scripts/taglines.py`, run it on a PC with the font installed and commit the new SVGs.

## How a mod's status is decided

I type the game version in the admin the day a patch drops, and GOG's build list fills in the history. Every new number (2.5 to 2.51, say) is a patch and starts everything over. Until I've checked my mods on it, the whole site goes Blackwall and script mods show as unconfirmed. Hotfixes are the ones with a letter or `_Fix` on the same number, like 2.31a. They don't reset anything unless I mark them as breaking.

From there:

- Script mods updated on Nexus since patch day show as updated, and the rest show as unconfirmed.
- Asset-only mods are assumed fine. They rarely break, so the site says that instead of promising they never do.
- I can mark any mod as works, in progress or needs update. A mark clears itself once the mod gets a Nexus update, or when a new patch comes out.

Spyglass keeps an eye on comments and bug reports. When reports on a mod suddenly pick up, it adds the mod to `data/reports.json` and the site shows it in red until I either confirm it or mark it as working. A Nexus update clears it too. That file only ever has counts and dates, never names or comment text.

When the patch alert is on, the Patch page opens with the Blackwall look, and the home page either stays yellow with a red notice bar or switches to Blackwall too, whichever I pick in the admin. On auto, the alert turns on once enough mods are marked as needing an update (the number is set in the admin too).

## Admin

Double-click `Admin.cmd` (or run `npm run admin`) and the admin opens at `http://localhost:4400/admin/`. It only runs on my PC. The live site's `/admin/` page is just a button that opens it, so I can bookmark that. Saving writes `data/status.json`, commits that one file and pushes it with my normal git login, then publishes the site. It's live a minute or two later. No tokens involved.

It shows each step while it publishes, then waits for the live site to have the new build before it says "Live now". If something fails, it says which step and why, with the full log underneath. Closing or reloading the page doesn't stop a publish, but closing the Admin.cmd window does.

- **Live site** checks for anything that would stop a publish or leave the site behind: saves that aren't live yet, commits on GitHub this PC doesn't have, the wrong branch, uncommitted files, a missing Conflict Begone list.
- **Your last saves** can bring back an old save as unsaved changes.
- **Mark all unconfirmed** sets every unconfirmed script mod in the list at once, for patch day. It leaves marks I've already made alone.

## Poll

Asks people which game version they're on and which mods they want backported. A small card shows on every page until they vote or close it, and the results are on `/poll/`.

- `data/poll.json` has the versions, the versions I'd backport to and the mods on offer, by Nexus id. The rest of my mods are behind a search box under those. Set `open` to false to stop voting and leave the results up. A new `id` starts a new poll at zero.
- GitHub Pages can't store votes, so they go to a small Cloudflare Worker in `poll/`, on the free plan. Its address is `api` in `data/poll.json`, and while that's empty the site doesn't show the poll at all.
- One vote per person, no login. The browser remembers its vote and can change it. Private windows and cleared cookies get caught by IP and browser version, with 5 votes at most from one IP. A VPN still gets around it. IPs are scrambled before they're saved.
- To try it on this PC, run `npm run poll:dev`, then `npm run dev` with `POLL_API` set to `http://localhost:8787`. Those votes stay local.

### Setting up Cloudflare

Once, about five minutes. It's free and doesn't need a card.

1. Make an account at `https://dash.cloudflare.com/sign-up` and click the link in the email they send. It won't deploy until the email is verified.
2. In the site folder, run `npm run poll:deploy`. The browser opens, sign in and press Allow.
3. It asks to register a workers.dev subdomain. Say yes and pick a name, like `cyanidex`. It's public, so no real names.
4. When it says "It works", commit `data/poll.json` and publish.

After that it runs by itself. Only run `npm run poll:deploy` again if something in `poll/` changes, votes are kept.

## Winter

It snows from December 1 to January 7. Snow piles up on cards, buttons and titles and falls off when you hover. Phones and reduced motion get the piles without the falling snow. The snowflake next to the Nexus button turns it off, and so does the switch in the footer. Adding `?snow` to the home page address turns it on any time of year. The rest of the year none of it loads.

## Publishing

There are no GitHub Actions. `npm run publish` fetches the latest from Nexus, GOG and CurseForge, builds both sites and pushes the finished files to the `gh-pages` branch, which GitHub Pages serves as-is. The admin runs it after every save, and its Publish button works with nothing changed too, to pick up new versions and stats. If Nexus, GOG or CurseForge is down, or the Conflict Begone list isn't there, the last copy goes out and the admin says so.

Each publish also puts up a `build.json` with an id for that build, which is how the admin knows it's live.

The site expects to live at `https://cyanidex.github.io/`. For a custom domain, set `SITE_URL` to the new address before publishing, and add the domain in the repo's Pages settings.
