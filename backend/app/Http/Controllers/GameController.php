<?php

namespace App\Http\Controllers;

use App\Game\GameMap;
use App\Game\MultiZombieSimulation;
use App\Models\Game;
use Closure;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class GameController extends Controller
{
    public function __construct(private GameMap $map, private MultiZombieSimulation $simulation) {}

    public function show(Request $request): JsonResponse
    {
        $state = DB::transaction(function () use ($request) {
            $game = $request->user()->game()->lockForUpdate()->firstOrCreate([], $this->startingState());

            $this->syncGame($game);
            if ($game->isDirty()) {
                $game->save();
            }

            return $this->state($game);
        }, attempts: 5);

        return response()->json($state);
    }

    public function move(Request $request): JsonResponse
    {
        $data = $request->validate([
            'direction' => ['required', Rule::in(array_keys(GameMap::DIRECTIONS))],
        ]);

        return $this->applyAction($request, 'move', $data, function (Game $game) use ($data): ?string {
            if ($game->status !== 'active') {
                return 'The game is not active.';
            }
            [$dx, $dy] = GameMap::DIRECTIONS[$data['direction']];
            $x = $game->player_x;
            $y = $game->player_y;

            if (! $this->map->canMove($x, $y, $dx, $dy)) {
                return 'Movement is blocked by the map.';
            }

            $game->player_x = $x + $dx;
            $game->player_y = $y + $dy;
            $game->player_facing = $data['direction'];

            return null;
        });
    }

    public function pause(Request $request): JsonResponse
    {
        return $this->applyAction($request, 'pause', [], function (Game $game): ?string {
            if ($game->status !== 'active') {
                return 'Only an active game can be paused.';
            }
            $game->status = 'paused';

            return null;
        });
    }

    public function attack(Request $request): JsonResponse
    {
        return $this->applyAction($request, 'attack', [], function (Game $game): ?string {
            if ($game->status !== 'active') {
                return 'The game is not active.';
            }

            $now = now()->getTimestampMs();
            if ($game->next_attack_at_ms !== null && $now < $game->next_attack_at_ms) {
                return 'The weapon is not ready to fire yet.';
            }

            $this->simulation->fire($game);
            $game->next_attack_at_ms = $now + config("game.weapons.{$game->weapon}.interval_ms");

            return null;
        });
    }

    public function selectWeapon(Request $request): JsonResponse
    {
        $data = $request->validate([
            'weapon' => ['required', Rule::in(array_keys(config('game.weapons')))],
        ]);

        return $this->applyAction($request, 'select_weapon', $data, function (Game $game) use ($data): ?string {
            if ($game->status !== 'active') {
                return 'The game is not active.';
            }

            $game->weapon = $data['weapon'];

            return null;
        });
    }

    public function upgradeDamage(Request $request): JsonResponse
    {
        return $this->applyAction($request, 'upgrade_damage', [], function (Game $game): ?string {
            if ($game->status !== 'active') {
                return 'The game is not active.';
            }

            $cost = $this->damageUpgradeCost($game);
            if ($game->coins < $cost) {
                return 'Not enough coins for the damage upgrade.';
            }

            $game->coins -= $cost;
            $game->damage_upgrade_level++;

            return null;
        });
    }

    public function resume(Request $request): JsonResponse
    {
        return $this->applyAction($request, 'resume', [], function (Game $game): ?string {
            if ($game->status !== 'paused') {
                return 'Only a paused game can be resumed.';
            }
            $game->status = 'active';
            $game->last_heartbeat_at = now()->startOfSecond();
            $game->simulated_at = now()->startOfSecond();

            return null;
        });
    }

    public function heartbeat(Request $request): JsonResponse
    {
        return $this->applyAction($request, 'heartbeat', [], function (Game $game): ?string {
            if ($game->status !== 'active') {
                return 'Only an active game can receive heartbeats.';
            }
            $game->last_heartbeat_at = now()->startOfSecond();

            return null;
        });
    }

    public function restart(Request $request): JsonResponse
    {
        return $this->applyAction($request, 'restart', [], function (Game $game): ?string {
            if ($game->status !== 'lost') {
                return 'Only a lost game can be restarted.';
            }

            $game->projectiles()->delete();
            $game->fill($this->startingState());

            return null;
        });
    }

    private function startingState(): array
    {
        $now = now()->startOfSecond();

        return [
            'round' => 1,
            'status' => 'active',
            'coins' => 0,
            'damage_upgrade_level' => 0,
            'zombies_defeated_in_round' => 0,
            'zombies_spawned_in_round' => 1,
            'spawn_cooldown_seconds' => config('game.zombie_spawn_interval_seconds'),
            'zombies' => [$this->simulation->newZombie()],
            'player_health' => config('game.starting_player_health'),
            'player_max_health' => config('game.starting_player_health'),
            'player_x' => config('game.starting_player_x'),
            'player_y' => config('game.starting_player_y'),
            'player_facing' => 'east',
            'weapon' => 'pistol',
            'next_attack_at_ms' => null,
            'last_heartbeat_at' => $now,
            'simulated_at' => $now,
        ];
    }

    private function applyAction(Request $request, string $type, array $payload, Closure $operation): JsonResponse
    {
        $data = $request->validate(['action_id' => ['required', 'uuid']]);
        $actionId = strtolower($data['action_id']);

        $result = DB::transaction(function () use ($request, $type, $payload, $operation, $actionId) {
            $game = $request->user()->game()->lockForUpdate()->first();
            abort_if($game === null, 409, 'Initialize the game before taking an action.');

            $expired = $this->syncGame($game);
            if ($game->isDirty()) {
                $game->save();
            }

            $previous = DB::table('game_actions')
                ->where('game_id', $game->id)
                ->where('action_id', $actionId)
                ->first();

            if ($previous !== null) {
                $previousPayload = json_decode($previous->payload, true, flags: JSON_THROW_ON_ERROR);
                if ($previous->action_type !== $type || $previousPayload !== $payload) {
                    return [
                        'status' => 409,
                        'body' => ['message' => 'Action ID already used for a different action.'],
                    ];
                }

                return [
                    'status' => 200,
                    'body' => json_decode($previous->response, true, flags: JSON_THROW_ON_ERROR),
                ];
            }

            if ($expired && $type !== 'resume') {
                return [
                    'status' => 409,
                    'body' => ['message' => 'Game paused due to heartbeat timeout. Resume to continue.'],
                ];
            }

            $error = $operation($game);
            if ($error !== null) {
                return ['status' => 409, 'body' => ['message' => $error]];
            }
            $game->save();
            $state = $this->state($game);

            DB::table('game_actions')->insert([
                'game_id' => $game->id,
                'action_id' => $actionId,
                'action_type' => $type,
                'payload' => json_encode($payload, JSON_THROW_ON_ERROR),
                'response' => json_encode($state, JSON_THROW_ON_ERROR),
                'created_at' => now(),
                'updated_at' => now(),
            ]);

            return ['status' => 200, 'body' => $state];
        }, attempts: 5);

        return response()->json($result['body'], $result['status']);
    }

    private function syncGame(Game $game): bool
    {
        if ($game->status !== 'active') {
            return false;
        }

        $now = now()->startOfSecond()->toImmutable();
        $deadline = $game->last_heartbeat_at?->addSeconds(config('game.heartbeat_timeout_seconds'));
        if ($deadline !== null) {
            $this->simulation->advance($game, $now->lessThan($deadline) ? $now : $deadline);
        }

        if ($game->status !== 'active') {
            return false;
        }

        if ($deadline !== null && $deadline->isFuture()) {
            return false;
        }

        $game->status = 'paused';

        return true;
    }

    private function state(Game $game): array
    {
        $zombies = array_map(fn (array $zombie): array => [
            'id' => $zombie['id'],
            'health' => $zombie['health'],
            'max_health' => $zombie['max_health'],
            'x' => $zombie['x'],
            'y' => $zombie['y'],
        ], $game->zombies);

        return [
            'map' => config('game.map'),
            'round' => $game->round,
            'zombies_in_round' => config('game.starting_zombies_per_round') + $game->round - 1,
            'zombies_defeated_in_round' => $game->zombies_defeated_in_round,
            'zombies_spawned_in_round' => $game->zombies_spawned_in_round,
            'zombie_spawn_interval_seconds' => config('game.zombie_spawn_interval_seconds'),
            'status' => $game->status,
            'last_heartbeat_at' => $game->last_heartbeat_at?->toISOString(),
            'heartbeat_timeout_seconds' => config('game.heartbeat_timeout_seconds'),
            'simulated_at' => $game->simulated_at?->toISOString(),
            'zombie_move_interval_seconds' => config('game.zombie_move_interval_seconds'),
            'projectile_steps_per_second' => config('game.projectile_steps_per_second'),
            'coins' => $game->coins,
            'damage_upgrade_level' => $game->damage_upgrade_level,
            'damage' => config('game.base_damage') + $game->damage_upgrade_level,
            'weapon' => $game->weapon,
            'weapons' => config('game.weapons'),
            'next_damage_upgrade_cost' => $this->damageUpgradeCost($game),
            'player' => [
                'health' => $game->player_health,
                'max_health' => $game->player_max_health,
                'x' => $game->player_x,
                'y' => $game->player_y,
                'facing' => $game->player_facing,
            ],
            'zombie' => $zombies[0] ?? null,
            'zombies' => $zombies,
            'projectiles' => $game->projectiles()->orderBy('id')->get(['id', 'x', 'y', 'direction', 'damage']),
        ];
    }

    private function damageUpgradeCost(Game $game): int
    {
        return config('game.damage_upgrade_base_cost')
            + config('game.damage_upgrade_cost_increment') * $game->damage_upgrade_level;
    }
}
