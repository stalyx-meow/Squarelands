# Squarelands

**Build cities, manage production and trade with friends in your browser.**

Found a city, refine ore, grow food and connect industrial centers by rail and air. Everyone on a server shares one persistent world.

[简体中文](readme.md) · [Gameplay guide (Chinese)](GAMEPLAY.md) · [Roadmap (Chinese)](docs/NEXT_STEPS.md) · [Development and deployment (Chinese)](DEVELOPMENT.md) · [Releases](https://github.com/stalyx-meow/Squarelands/releases)

## 2.1.0 · Economy and logistics

Start with wind power, a waterworks beside fresh water and a grain field. Power is used immediately and only batteries store surplus. Grain, staple foods, fresh produce, crude oil and fuel have dedicated storage. Inventory shows stock movements and incoming reservations. Compare routes and set minimum loads, waiting times and priority cargo for automatic dispatch.

Hosts can pause the world or choose 0.5×, 1×, 2× or 4× speed. AI factions and city stewardship are separate opt-in features. Players grant permissions and budgets per city. Back up the world before upgrading. Existing stocks and outstanding shipments survive migration. Simulation stops while the server is offline.

## Download the full game

**For solo play or hosting, download Server only.** It includes the web game, server console and runtime. Extract the archive, run Squarelands Server, start the world and open the game from the console. Friends can join in a browser using the URL you share.

| Platform | Solo play and hosting | Optional desktop window |
| --- | --- | --- |
| Windows x64 | [Server ZIP](https://github.com/stalyx-meow/Squarelands/releases/download/continuous/Squarelands-Server-win-x64.zip) | [Client ZIP](https://github.com/stalyx-meow/Squarelands/releases/download/continuous/Squarelands-Client-win-x64.zip) |
| macOS (Apple silicon) | [Server ZIP](https://github.com/stalyx-meow/Squarelands/releases/download/continuous/Squarelands-Server-mac-arm64.zip) | [Client ZIP](https://github.com/stalyx-meow/Squarelands/releases/download/continuous/Squarelands-Client-mac-arm64.zip) |
| macOS (Intel) | [Server ZIP](https://github.com/stalyx-meow/Squarelands/releases/download/continuous/Squarelands-Server-mac-x64.zip) | [Client ZIP](https://github.com/stalyx-meow/Squarelands/releases/download/continuous/Squarelands-Client-mac-x64.zip) |
| Linux x64 (desktop) | [Server tar.gz](https://github.com/stalyx-meow/Squarelands/releases/download/continuous/Squarelands-Server-linux-x64.tar.gz) | [Client tar.gz](https://github.com/stalyx-meow/Squarelands/releases/download/continuous/Squarelands-Client-linux-x64.tar.gz) |

After each push to `main` passes all checks and builds, these links point to the new [prerelease](https://github.com/stalyx-meow/Squarelands/releases/tag/continuous). Use the [SHA-256 checksums](https://github.com/stalyx-meow/Squarelands/releases/download/continuous/SHA256SUMS.txt) to verify your download. [Versioned releases](https://github.com/stalyx-meow/Squarelands/releases) for `v*` tags remain available separately.

**Stop the world and back it up before upgrading.** Installed lightweight updates take precedence over bundled code. To use the new package’s code, keep the world stopped and click **Roll back code** until the button is disabled. Then start the world.

![World map in a browser](docs/preview.png)

[Preview the sign-in screen](docs/web-login.png)

## Join a world

Open the URL your host shares, such as `http://192.168.1.10:3210` or `https://game.example.com`. Register or sign in with your existing account on that server.

- Found your first city for free on unclaimed plains, hills or a plateau. Secure food, water and housing early.
- Drag to pan and use the mouse wheel or pinch to zoom. Select a tile to inspect its terrain, deposits, owner and available actions.
- Switch cities and check resources at the top of the screen. Use the bottom navigation to manage inventory, trade, freight, alliances and messages.

## Host from source

Install **Node.js 24+**. Run the following command from the project root. The web game needs no desktop dependencies.

```sh
npm start
```

Open [http://127.0.0.1:3210](http://127.0.0.1:3210). The terminal shows the initial `root` password on first launch. Save it and change it in the admin panel. Players can register their own accounts.

For LAN play, listen on all interfaces for web traffic and keep the compatibility TCP service on the host.

```sh
HOST=0.0.0.0 TCP_HOST=127.0.0.1 npm start
```

In Windows PowerShell, run `$env:HOST="0.0.0.0"` and `$env:TCP_HOST="127.0.0.1"` before `npm start`. Share the URL with your computer’s LAN IP in place of `127.0.0.1`. For public hosting, configure an [HTTPS reverse proxy](DEVELOPMENT.md#https-反向代理示例). Browsers use port **3210** by default and never need access to the [compatibility TCP service](docs/TCP_PROTOCOL.md) on port 3211.

## Rules

City upgrades expand claim capacity; tiles must be claimed manually. Default max level is five. Builder/freight reserves default to four each. Refine ores into ingots and oil into fuel. Residents consume several everyday goods. Storage is per resource, money uncapped. Automatic restock defaults to 5% of capacity, sale retention to 95%; customize/disable by resource. Recurring transfers are available.

Rail carries 250 units per worker, air 500, normal freight 50. Eligible affordable rail/air with enough crew takes priority. Rail favors short trips, air long trips, crossing at about 50 equal-distance tiles. Rail has a separate layer and supports owned water tiles. Stations/airports directly access city inventory; both endpoints need operating facilities. Railway must connect station tiles; air needs fuel. Normal freight shows dispatch-time fallback reasons.

Alliances support invitations, applications and approval, removal, departure, administrators, internal discounts/tariffs and external embargoes. Broadcasts are public, whispers private, alliance chat current-member-only. Freight visibility is restricted to participants, including root. Root can edit accounts, tiles and buildings, and adjust 439 world settings.

## Development and optional desktop apps

- `npm run check` checks JavaScript syntax. `npm test` covers game rules, persistence, HTTP and TCP.
- Run `npm ci` for Electron development. Use `npm run server:app` for the graphical server console or `npm run desktop` to open the web game in a desktop window.
- `npm run pack:client` packages the desktop window. `npm run pack:server` packages the server console.
- `npm run pack:update` bundles the website, shared rules and server code. Stop and back up the world before installing a trusted `.squarelands-update.gz` in the console. Players can refresh their tabs after the server restarts.

## Saves and license

The server stores accounts and world state in `game.sqlite`. The command line uses `data/` by default. The graphical console uses a separate world folder. Check the folder when reusing an existing save and run only one server per database.

The current version retains schema 2. Stop the server and back up the entire world directory before upgrading. Keep existing `backup-before-v130-*.sqlite` files. Downgrades require the matching pre-update database. The world freezes while the server is stopped.

The source code is available under the [MIT license](LICENSE).
