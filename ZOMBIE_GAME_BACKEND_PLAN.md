# Zombie Incremental Game: Backend MVP Plan

**Status:** MVP plan approved; combat details and balancing remain to be decided.

## Concept

A single-player web game where players defeat zombies in increasingly difficult
rounds, earn resources, and buy upgrades. This plan covers the **Laravel backend
only**; a separate frontend will interact with its API and display the world in
an isometric 2.5D view.

### Proposed mechanics

The agreed mechanics and remaining starting assumptions are:

- Each round contains a number of zombies; each zombie has health.
- Players can select a pistol, SMG, or shotgun and hold fire. The pistol and
  SMG fire one projectile in the facing direction; the shotgun fires three in
  a spread. They fire at up to 2, 5, and 1 shots per second respectively.
  Ammunition is unlimited, and damage comes from upgrades.
- Defeating zombies grants coins. Clearing a round unlocks the next one.
- Players spend coins on damage upgrades between or during rounds. Upgrades
  persist until the player loses.
- The player moves one step at a time in any of eight directions and faces the
  direction of their last movement. Zombies chase the player in real time,
  navigate obstacles, and repeatedly deal damage when close enough. The player
  loses when their health reaches zero or below.
- The MVP uses one small fixed map with rectangular obstacles. Map dimensions,
  movement, projectile, and combat values are provisional until balancing.
- Player health is fully restored between rounds. Starting a new run after a
  loss resets the round, coins, health, and upgrades.
- Each round adds one zombie; zombie health stays constant. Individual kill
  rewards are provisionally fixed, so total round rewards increase.
- Zombies spawn over time and remain on the map until killed. The next round
  begins after all zombies in the current round have been defeated.
- Progress is saved on the server. Players can pause explicitly; the game also
  pauses automatically after a disconnect and does not advance while paused.

## MVP scope

### Accounts

- Register, sign in, and sign out.
- Each account has one saved game.
- Authenticated players can access only their own game.

### Game state

- Create an initial game when a player starts for the first time.
- Retrieve the map, player position and health, current round, zombie health and
  position, coins, upgrade levels, derived damage, and whether the run is active,
  paused, or lost.
- Persist progress after each accepted action.

### Game actions

- **Fire:** create projectiles according to the selected weapon. The server
  simulates its travel and collisions; when it hits a zombie, apply
  server-calculated damage. On defeat, award coins and spawn the next zombie or
  advance to the next round.
- **Buy upgrade:** validate the upgrade and its cost, deduct coins, and update
  the player's damage.
- **Move:** take one step in the requested direction and face that direction.
  The server prevents movement through obstacles or outside the map.
- **Pause and resume:** control the active run. A client heartbeat allows the
  server to detect a disconnect and pause automatically.
- **Restart:** after a loss, start a new run with reset progress.
- Return the updated game state or a clear error for each action.

### Backend authority

- The server calculates positions, projectile travel, damage, costs, rewards,
  and round progression. Clients cannot submit their own positions, results, or
  balances.
- The server determines zombie movement, projectiles, and zombie damage over
  time while play is active. Heartbeat timeout and disconnect handling must
  ensure the game stops advancing after the connection is considered lost.
- Process each action atomically and protect against concurrent requests
  spending the same coins or applying conflicting attacks.
- Rate-limit actions to reduce abuse. This is not a guarantee against cheating.
- Use an action identifier to prevent an accidental retry from applying the
  same attack or purchase twice.

## Out of scope

- Frontend, animations, sound, and artwork.
- Real-time multiplayer, leaderboards, and social features.
- Offline progress, automatic player attacks, prestige, inventory, and multiple
  upgrade types.
- Payments, subscriptions, and an admin interface.

## Proposed API

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | `/api/register` | Create an account |
| POST | `/api/login` | Sign in |
| POST | `/api/logout` | Sign out |
| GET | `/api/game` | Get or initialize the player's game |
| POST | `/api/game/attack` | Fire in the player's facing direction |
| POST | `/api/game/weapon` | Select a weapon |
| POST | `/api/game/upgrades/damage` | Buy one damage upgrade |
| POST | `/api/game/move` | Move one step in the requested direction |
| POST | `/api/game/pause` | Pause the active run |
| POST | `/api/game/resume` | Resume a paused run |
| POST | `/api/game/heartbeat` | Indicate that the client is connected |
| POST | `/api/game/restart` | Start a new run after losing |

Game actions include a client-generated action identifier. Retrying an accepted
action with the same identifier returns its original result without applying it
again. Reusing an identifier for a different action or payload returns an error.
Endpoints and response formats are proposals to finalize before implementation.

## Implementation approach

- Laravel and a relational database.
- Laravel Sanctum for API authentication; choose cookie or token authentication
  based on the frontend's origin. The application will run on a local Fedora
  server.
- Store each player's progress and processed action identifiers in the database.
- Keep game rules and balancing formulas on the server, separate from API
  controllers.
- Represent the map using 2D world coordinates; the frontend handles the
  isometric projection. The server validates collisions and zombie navigation.
- Use database transactions and row locking for game actions; enforce action
  identifier uniqueness per player.
- Start with simple, documented formulas and adjust their values after playtesting.
- Define the heartbeat timeout and how elapsed time is processed before
  implementing real-time movement. Stop movement when play pauses and do not
  advance the game after the disconnect timeout.

## Proposed phases

1. **Foundation:** create the Laravel project, database configuration, and
   authentication endpoints.
2. **Saved game:** define and initialize the player state and expose it through
   the API.
3. **Movement, combat and rounds:** implement the map, player movement, zombie
   navigation and attacks, pause and disconnect handling, loss and restart,
   rewards, and round progression.
4. **Upgrades:** implement damage upgrades and server-side affordability checks.
5. **Reliability and verification:** add action deduplication, concurrency
   protection, rate limits, focused tests, and API/setup documentation.

## Acceptance criteria

- A new player can register, sign in, and retrieve an initial game.
- A fired projectile travels in the player's facing direction, is stopped by
  obstacles, and damages a zombie it hits. Defeating a zombie grants the correct
  reward exactly once.
- A player loses when their health reaches zero or below, and upgrades do not
  persist into a new run.
- Zombies repeatedly damage the player when close enough; the game does not
  progress offline.
- A movement command moves the player one server-controlled step without
  crossing map boundaries or obstacles and sets their facing direction. Zombies
  navigate toward the player.
- Explicit pause stops movement and combat; after a disconnect timeout the game
  automatically pauses and no further time is simulated until resumed.
- Defeating the final zombie advances the round and creates the next zombie.
- Player health is restored between rounds. Restarting after a loss resets the
  round, coins, health, and upgrades.
- Buying an affordable upgrade deducts the correct cost and increases damage;
  an unaffordable purchase leaves the state unchanged.
- Repeating an action identifier does not repeat its effects, and conflicting
  concurrent actions cannot duplicate rewards or spend the same coins twice.
- A player cannot read or modify another player's game or set their own balance,
  damage, or round directly.
- Invalid and rate-limited requests return clear errors without changing state.
- Progress remains available after signing out and back in.

## Decisions for approval

1. What heartbeat interval and disconnect timeout should be used?
2. Is the provisional fixed map suitable, or should its layout change?
3. Will the frontend share the backend's origin? This affects authentication.
4. What initial health, step size, zombie and projectile speeds, attack interval,
   difficulty, reward, upgrade-cost, and rate-limit values
   feel right? These can be decided later and tuned through playtesting.
