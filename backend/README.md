# Zombie game backend

The backend provides session-based authentication and a saved initial game
state, player movement, shooting, zombie combat, and pause/resume for a same-origin
browser frontend.

## Local setup

Requires PHP 8.3 or later with SQLite support and Composer.

```bash
composer install
cp .env.example .env
php artisan key:generate
touch database/database.sqlite
php artisan migrate
php artisan serve
```

For a minimal browser playtest, open `http://127.0.0.1:8000/playtest.html` after
starting the server. Sign in or create an account, move with WASD or the arrow
keys, choose a weapon, and hold the map or Fire to shoot. The client also
supports upgrades, pause, resume, and restart.

Open **Settings** to change keyboard controls. Each action can have two
different keys, and a key cannot be assigned twice. Bindings are saved in the
current browser, not the account. The defaults include WASD or arrow keys for
movement, Space to fire, 1-3 to select weapons, U to upgrade, P to pause,
R to resume, and N to restart. Gameplay continues while settings are open.
Some system and browser shortcuts cannot be
captured by the page.

The default development database is SQLite. It waits up to five seconds for
database locks and acquires write locks at the start of transactions. For a
deployed server, configure the environment, use HTTPS, and disable debug mode.
The multi-zombie migration cannot be rolled back while saved games exist,
because a single-zombie schema cannot represent every live zombie.

## Authentication API

Before submitting a form, request `GET /sanctum/csrf-cookie`. Send the decoded
`XSRF-TOKEN` cookie as the `X-XSRF-TOKEN` header on state-changing requests, and
include session cookies. Browser requests should send `Accept: application/json`.

- `POST /api/register`: `name`, `email`, `password`, and
  `password_confirmation`; registers and signs in.
- `POST /api/login`: `email` and `password`; signs in.
- `GET /api/user`: returns the authenticated user.
- `POST /api/logout`: signs out and invalidates the session.

Registration and login are rate limited. After login or registration, obtain a
fresh CSRF cookie before the next state-changing request.

## Game state API

`GET /api/game` requires authentication. It creates a game on the first request
and returns the same saved game on subsequent requests. Each account has its
own game. The response includes the map, round, status, coins, damage upgrade level,
damage, player health and coordinates, and a `zombies` array. Each zombie has
its own ID, health, and coordinates. The legacy `zombie` field contains the first
zombie or `null` when none are alive; clients should use `zombies`.
Retries of actions accepted before the multi-zombie migration retain their
original response shape.

`POST /api/game/move` takes an `action_id` UUID and a `direction`: `north`,
`north_east`, `east`, `south_east`, `south`, `south_west`, `west`, or
`north_west`. Call `GET /api/game` first to initialize the game. Each successful
action moves one grid unit in each requested axis and sets the player's facing;
the initial facing is east. Diagonal movement cannot cut through obstacle
corners. Blocked movement or a non-active game returns HTTP 409 without moving.
Repeating a successful action ID and direction returns the original response;
reusing the ID for a different direction returns HTTP 409. Movement is
temporarily limited to 600 requests per minute per user.

`POST /api/game/pause` and `POST /api/game/resume` each take an `action_id`
UUID. They change an active game to paused and a paused game to active,
respectively. Repeating an accepted action ID returns its original response;
reusing it for another action returns HTTP 409. A paused game cannot be moved.

`POST /api/game/weapon` takes an `action_id` UUID and a `weapon` (`pistol`,
`smg`, or `shotgun`). All weapons are available at no cost and can be changed
while the game is active. Games start with a pistol, including existing saves
after migration; restarting also selects the pistol. Weapon switching does not
clear the previous shot's cooldown.

`POST /api/game/attack` takes an `action_id` UUID and fires the selected weapon.
The pistol fires one projectile with a 500 ms cooldown, the SMG one with a
200 ms cooldown, and the shotgun three with a 1000 ms cooldown. Shotgun
projectiles travel forward and in the two neighboring directions; each deals
the current damage. The server enforces the cooldown and returns HTTP 409 for
an early shot. Ammunition is unlimited. Projectiles move two grid steps per
second, stop at obstacles or map edges, and damage zombies they hit. The response
includes the selected weapon, weapon intervals, active projectiles, and their
speed. Movement and collisions advance only when game time is simulated, and
accepted attack retries do not fire twice. A projectile hits one zombie, even
if several share a cell.

`POST /api/game/heartbeat` takes a new `action_id` UUID on each heartbeat.
Send a heartbeat every five seconds while playing. After 15 seconds without an
accepted heartbeat, the run is considered paused and must be explicitly
resumed; a late heartbeat returns HTTP 409. Retrying an accepted heartbeat with
the same action ID returns its original response without extending the timeout.
The provisional timeout is configured in `config/game.php`.

Timeouts and zombie movement are evaluated when the next game request arrives,
rather than by a background worker. Simulation stops at the heartbeat deadline
and does not catch up while paused. The response includes `last_heartbeat_at`,
`heartbeat_timeout_seconds`, `simulated_at`, and `zombie_move_interval_seconds`.
Games created before heartbeat tracking are paused on their next request and can
then be resumed.

Each zombie moves one grid step per second toward the player, taking a shortest
traversable route around obstacles. When it reaches an adjacent cell, it attacks
once per second for 10 health; attacks cannot cross blocked corners. Zombies
can share cells and attack independently. The speed, attack interval, and damage
are provisional. At zero health, the game becomes lost and stops advancing.

Each defeated zombie awards 10 coins. Round one has one zombie; each subsequent
round has one more. Zombie health remains constant, and player health is fully
restored when a round is cleared. The first zombie appears immediately, then
another spawns every active second until the round's quota is reached.
Living zombies remain on the map, and the next round starts only when all
zombies in the current round have been defeated. Spawn timing and other values
are provisional. Existing games finish their current spawn countdown before
using the new interval.

`POST /api/game/upgrades/damage` takes an `action_id` UUID and buys one damage
upgrade while the game is active. The first upgrade costs 30 coins; each later
upgrade costs 60 more than the previous one. Each level adds one damage to
future shots. The response includes `next_damage_upgrade_cost`; insufficient
coins return HTTP 409 without a purchase. Projectiles already fired keep their
original damage. Costs and damage are provisional.

`POST /api/game/restart` takes an `action_id` UUID and starts a fresh run only
after a loss. It resets the round, coins, upgrades, player and zombie state, and
timers to the configured starting values. Action IDs remain reserved across
runs, so retrying an earlier action cannot affect the new run.

All game actions share the same per-game action ID namespace. A successful retry
returns the original response snapshot, which may be older than the current game
state; use `GET /api/game` for the latest state. Invalid input returns HTTP 422,
unauthenticated requests return 401, missing or invalid CSRF tokens return 419,
and rate-limited requests return 429.

## Browser request example

The frontend must be served from the same origin as the backend. After login or
registration, refresh the CSRF cookie before sending game actions:

```js
async function refreshCsrf() {
    const response = await fetch('/sanctum/csrf-cookie', {
        credentials: 'same-origin',
    });
    if (!response.ok) throw new Error(`CSRF setup failed: ${response.status}`);
}

async function postJson(path, body) {
    const cookie = document.cookie.split('; ')
        .find(value => value.startsWith('XSRF-TOKEN='));
    if (!cookie) throw new Error('Missing CSRF cookie');

    const response = await fetch(path, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
            'Accept': 'application/json',
            'Content-Type': 'application/json',
            'X-XSRF-TOKEN': decodeURIComponent(cookie.slice('XSRF-TOKEN='.length)),
        },
        body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || `Request failed: ${response.status}`);
    return data;
}

async function signIn(email, password) {
    await refreshCsrf();
    await postJson('/api/login', { email, password });
    await refreshCsrf();
}

// Keep this object if retrying: generating a new ID would perform a new action.
const move = { action_id: crypto.randomUUID(), direction: 'east' };
// After signIn(...) and GET /api/game:
// await postJson('/api/game/move', move);
```

Send heartbeats with a fresh action ID every five seconds while playing. Poll
`GET /api/game` for the latest simulated positions; the backend does not push
updates to the browser.

Starting values, the fixed map, and the temporary damage calculation are
placeholders pending game balancing. They can be adjusted in `config/game.php`;
changing starting values does not reset existing saved games. The map uses 2D
world coordinates: its width and height bound a grid starting at (0, 0), and
obstacles are rectangles with an origin, width, and height. The frontend is
responsible for the isometric projection.

---

<p align="center"><a href="https://laravel.com" target="_blank"><img src="https://raw.githubusercontent.com/laravel/art/master/logo-lockup/5%20SVG/2%20CMYK/1%20Full%20Color/laravel-logolockup-cmyk-red.svg" width="400" alt="Laravel Logo"></a></p>

<p align="center">
<a href="https://github.com/laravel/framework/actions"><img src="https://github.com/laravel/framework/workflows/tests/badge.svg" alt="Build Status"></a>
<a href="https://packagist.org/packages/laravel/framework"><img src="https://img.shields.io/packagist/dt/laravel/framework" alt="Total Downloads"></a>
<a href="https://packagist.org/packages/laravel/framework"><img src="https://img.shields.io/packagist/v/laravel/framework" alt="Latest Stable Version"></a>
<a href="https://packagist.org/packages/laravel/framework"><img src="https://img.shields.io/packagist/l/laravel/framework" alt="License"></a>
</p>

## About Laravel

Laravel is a web application framework with expressive, elegant syntax. We believe development must be an enjoyable and creative experience to be truly fulfilling. Laravel takes the pain out of development by easing common tasks used in many web projects, such as:

- [Simple, fast routing engine](https://laravel.com/docs/routing).
- [Powerful dependency injection container](https://laravel.com/docs/container).
- Multiple back-ends for [session](https://laravel.com/docs/session) and [cache](https://laravel.com/docs/cache) storage.
- Expressive, intuitive [database ORM](https://laravel.com/docs/eloquent).
- Database agnostic [schema migrations](https://laravel.com/docs/migrations).
- [Robust background job processing](https://laravel.com/docs/queues).
- [Real-time event broadcasting](https://laravel.com/docs/broadcasting).

Laravel is accessible, powerful, and provides tools required for large, robust applications.

## Learning Laravel

Laravel has the most extensive and thorough [documentation](https://laravel.com/docs) and video tutorial library of all modern web application frameworks, making it a breeze to get started with the framework.

In addition, [Laracasts](https://laracasts.com) contains thousands of video tutorials on a range of topics including Laravel, modern PHP, unit testing, and JavaScript. Boost your skills by digging into our comprehensive video library.

You can also watch bite-sized lessons with real-world projects on [Laravel Learn](https://laravel.com/learn), where you will be guided through building a Laravel application from scratch while learning PHP fundamentals.

## Agentic Development

Laravel's predictable structure and conventions make it ideal for AI coding agents like Claude Code, Cursor, and GitHub Copilot. Install [Laravel Boost](https://laravel.com/docs/ai) to supercharge your AI workflow:

```bash
composer require laravel/boost --dev

php artisan boost:install
```

Boost provides your agent 15+ tools and skills that help agents build Laravel applications while following best practices.

## Contributing

Thank you for considering contributing to the Laravel framework! The contribution guide can be found in the [Laravel documentation](https://laravel.com/docs/contributions).

## Code of Conduct

In order to ensure that the Laravel community is welcoming to all, please review and abide by the [Code of Conduct](https://laravel.com/docs/contributions#code-of-conduct).

## Security Vulnerabilities

If you discover a security vulnerability within Laravel, please send an e-mail to Taylor Otwell via [taylor@laravel.com](mailto:taylor@laravel.com). All security vulnerabilities will be promptly addressed.

## License

The Laravel framework is open-sourced software licensed under the [MIT license](https://opensource.org/licenses/MIT).
