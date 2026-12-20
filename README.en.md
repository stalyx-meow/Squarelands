# Squarelands

**Build cities, manage production and trade with friends in your browser.**

Found a city, refine ore, grow food and connect industrial centers by rail and air. Everyone on a server shares one persistent world.

[简体中文](readme.md) · [Gameplay guide (Chinese)](GAMEPLAY.md) · [Roadmap (Chinese)](docs/NEXT_STEPS.md) · [Development and deployment (Chinese)](DEVELOPMENT.md) · [Releases](https://github.com/stalyx-meow/Squarelands/releases)

## 3.0.0 · Living world, including the 2.5 alliance update

- **Alliances** now have a shared treasury, six wonders, majority votes, tenders, trade agreements and rail access treaties.
- **World** brings four seasons, six events, migration and city policies. Finance upgrades, buy project bonds or share in another player's factory or transport revenue. Every 30 simulation days, six titles are awarded. Cities and assets carry over.
- **Limited wars** require root to opt in separately after enabling co-op. Both alliances approve the outpost and budgets. Each corps needs its owner's consent. All player cities remain protected.

## 2.4.0 · Continental transport

Build a station in each of two cities you control. Use City planning → Rail to connect both station tiles. In Logistics, open Timetable to prioritize goods and set departure intervals. Rail operations lets you upgrade track and publish fees. Negotiate access under Transit rights. Independent AI factions can also build and operate railways.

**Co-op is optional.** New worlds start in peace. Upgraded worlds retain their co-op settings. Root can enable co-op under Admin. Build barracks, buy or manufacture equipment, and open Corps to recruit infantry. Set spending and withdrawal limits, guard your cities, challenge neutral outposts or invite a player or AI supplier to support a caravan. Co-op alone does not enable combat between players.

## 2.3.0 · Industrial development

Build and power a school and a laboratory in one city. Open **City → Research** and start with Smelting to unlock steelworks, machinery factories and chip fabs in sequence. Trace inputs in **Storage → Production chains**, import finished goods or trade permanent licenses under **Research → Licensing**. The energy branch unlocks nuclear plants and faster battery charging and discharging.

At level 3, open **City → Specialization** to choose one of seven paths. The first choice is free. Changing paths costs 300 funds and takes 90 simulation seconds. A blast furnace next to an iron mine produces 15% more. Clustered factories raise emissions, so keep homes near services and away from smokestacks. Construction previews show bonuses and emissions. Independent AI factions choose layouts and research based on eight development preferences.

## Download the full game

**Joining a friend?** Open the URL your host shares in a browser and register or sign in. To play solo or host a world, follow these steps.

1. Install [Node.js 24 or later](https://nodejs.org/), then download and extract [Squarelands-Web.zip](https://github.com/stalyx-meow/Squarelands/releases/download/continuous/Squarelands-Web.zip). The same ZIP works on all three platforms. You can skip `npm ci`.
2. Double-click `start.bat` on Windows or `start.command` on macOS. On Linux, run `sh start.sh` in the extracted folder.
3. The script opens [the local game](http://127.0.0.1:3210) in your default browser. On first launch, save the initial `root` password from the terminal and change it in the admin panel.
4. Keep the terminal open while playing. Closing the browser leaves the world running. Press `Ctrl+C` in the terminal to stop the server.

Successful releases from `main` update the [continuous prerelease](https://github.com/stalyx-meow/Squarelands/releases/tag/continuous). Verify it with [SHA256SUMS.txt](https://github.com/stalyx-meow/Squarelands/releases/download/continuous/SHA256SUMS.txt) or choose a [versioned release](https://github.com/stalyx-meow/Squarelands/releases). **Stop the server and [back up your world](#saves-and-license) before upgrading.**

![World map in a browser](docs/preview.png)

[Preview the sign-in screen](docs/web-login.png)

## Join a world

Open the URL your host shares, such as `http://192.168.1.10:3210` or `https://game.example.com`. Register or sign in with your existing account on that server.

- Found your first city for free on unclaimed plains, hills or a plateau. Secure food, water and housing early.
- Drag to pan and use the mouse wheel or pinch to zoom. Select a tile to inspect its terrain, deposits, owner and available actions.
- Switch cities and check resources at the top of the screen. Use the bottom navigation to manage inventory, trade, freight, alliances and messages.

## Command-line hosting and LAN play

Run `node server/index.js` or `npm start` from the extracted folder or the source root to start the server without opening a browser. By default, only the host can access [http://127.0.0.1:3210](http://127.0.0.1:3210).

For LAN play, listen on all interfaces for web traffic and keep the compatibility TCP service on the host.

```sh
HOST=0.0.0.0 TCP_HOST=127.0.0.1 npm start
```

In Windows PowerShell, run `$env:HOST="0.0.0.0"` and `$env:TCP_HOST="127.0.0.1"` before `npm start`. Share the URL with your computer’s LAN IP in place of `127.0.0.1`. For public hosting, configure an [HTTPS reverse proxy](DEVELOPMENT.md#https-反向代理示例). Browsers use port **3210** by default and never need access to the [compatibility TCP service](docs/TCP_PROTOCOL.md) on port 3211.

## Rules

City upgrades expand claim capacity. Claim tiles manually. Default max level is five. Builder/freight reserves default to four each. Refine ores into ingots and oil into fuel. Residents consume several everyday goods. Fresh goods share cold storage. Other goods have separate limits. Funds are uncapped. Automatic restock defaults to 5% of capacity, sale retention to 95%. Adjust or disable each threshold per resource. Recurring transfers are available.

Rail carries 250 units per worker, air 500, normal freight 50. Eligible affordable rail/air with enough crew takes priority. Rail favors short trips, air long trips, crossing at about 50 equal-distance tiles. Rail has a separate layer and supports owned water tiles. Stations/airports directly access city inventory; both endpoints need operating facilities. Railway must connect station tiles; air needs fuel. Normal freight shows dispatch-time fallback reasons.

Alliances support invitations, applications and approval, removal, departure, administrators, internal discounts/tariffs and external embargoes. Broadcasts are public, whispers private, alliance chat current-member-only. Freight visibility is restricted to participants, including root. Root can edit accounts, tiles and buildings, and adjust world settings.

## Development and packaging

Run `npm ci` in the source root to install development dependencies. `npm run check` checks JavaScript syntax. `npm test` covers game rules, persistence, HTTP and TCP. Run `npm run pack` to build the web ZIP and `npm run check:pack` to verify it. See the [development guide](DEVELOPMENT.md) for details.

## Saves and license

The server stores accounts and world state in `data/game.sqlite` by default. Before upgrading, stop the server and back up the entire save folder. Copy its contents into the new `data/` folder or set `DATA_DIR` to the save folder. Check that `game.sqlite` sits directly inside that folder before starting. Run only one server per database.

If you used the old graphical server, stop the world and open its save folder from the console, then follow the steps above. Historical releases remain available. Future releases will ship only the web game, with no desktop apps or separate update packages.

The current version retains schema 2. Upgrading a 2.4 world to 3.0 creates one `backup-before-v300-*.sqlite` backup and preserves co-op settings, troops and in-flight cargo. Wars and world goals start disabled. The first load of a 2.3 save creates a `backup-before-v240-*.sqlite` backup. Existing rail remains single track. Inventory, shipments and shop timers carry over. Loading a 2.2 world creates a `backup-before-v230-*.sqlite` file on first migration. Existing buildings keep running. Stock starts at zero for the three new industrial goods. Keep existing `backup-before-v130-*.sqlite` files. Downgrades require the matching pre-update database. The world freezes while the server is stopped.

The source code is available under the [MIT license](LICENSE).
