# CyanideX Minecraft site

This is the site for my Minecraft mods and resource packs, at `https://cyanidex.github.io/minecraft/`. It lists everything with its version, loader and Minecraft versions, and shows what I'm still working on.

It's built and published together with my Cyberpunk site, from the folder above this one. Downloads and versions come from CurseForge on every publish.

To work on just this one, run these in the folder above, after `npm install` and `npm run fetch`:

```
npm run minecraft:dev    # local copy at http://localhost:4321/minecraft/
npm run minecraft:build  # into dist/minecraft/
```

## Changing what's on it

Everything is in `data/mods.json`. The order in the file is the order on the site.

- `place` is where it goes: `showcase`, `listed`, `upcoming` or `off`. A single showcase item gets a wide card.
- `type` is the filter it falls under. `Packs` puts it on the Packs page.
- `needs` is what players have to install first. Leave it out if that's nothing.
- `curseforge` is the last part of the page's address, like `texture-packs/unity` or `mc-mods/some-mod`. Downloads, version and date come from there, so `version` and `updated` are only used when CurseForge can't be reached.
- `modrinth` is the same for Modrinth, like `resourcepack/some-pack`. The button only shows up once it's set.
- `minecraft` is typed by hand.

To release something, change its `place`, then add `version`, `released`, `updated` and `curseforge`. It says NEW for 30 days after `released` and UPDATED for 14 days after an update, counted from the last publish.

Pictures go by the same `id`:

- `src/assets/art/<id>.webp` is the card, 1280x720. Every item needs one.
- `src/assets/shots/<id>/1.jpg`, `2.jpg` and so on are the screenshots in the details panel.

If CurseForge is down, the last numbers go out again.
