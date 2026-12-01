<?php

namespace App\Game;

use App\Models\Game;
use Carbon\CarbonImmutable;
use Illuminate\Support\Str;
use SplQueue;

class MultiZombieSimulation
{
    public function __construct(private GameMap $map) {}

    public function newZombie(): array
    {
        return [
            'id' => (string) Str::uuid(),
            'health' => config('game.starting_zombie_health'),
            'max_health' => config('game.starting_zombie_health'),
            'x' => config('game.starting_zombie_x'),
            'y' => config('game.starting_zombie_y'),
            'attack_cooldown_seconds' => 0,
        ];
    }

    public function fire(Game $game): void
    {
        $damage = config('game.base_damage') + $game->damage_upgrade_level;
        $zombies = $game->zombies;
        $directions = [$game->player_facing];
        if ($game->weapon === 'shotgun') {
            $allDirections = array_keys(GameMap::DIRECTIONS);
            $facing = array_search($game->player_facing, $allDirections, true);
            if ($facing === false) {
                throw new \LogicException('Invalid player facing direction.');
            }
            $directions = [
                $allDirections[($facing + count($allDirections) - 1) % count($allDirections)],
                $game->player_facing,
                $allDirections[($facing + 1) % count($allDirections)],
            ];
        }

        foreach ($directions as $direction) {
            if ($this->hitAt($game, $zombies, $game->player_x, $game->player_y, $damage)) {
                continue;
            }

            $game->projectiles()->create([
                'x' => $game->player_x,
                'y' => $game->player_y,
                'direction' => $direction,
                'damage' => $damage,
            ]);
        }
        $game->zombies = array_values($zombies);
    }

    public function advance(Game $game, CarbonImmutable $until): void
    {
        if ($game->simulated_at === null) {
            $game->simulated_at = $until;

            return;
        }

        $interval = config('game.zombie_move_interval_seconds');
        $elapsed = $until->getTimestamp() - $game->simulated_at->getTimestamp();
        $steps = max(0, intdiv($elapsed, $interval));
        $zombies = $game->zombies;
        $projectiles = $game->projectiles()->orderBy('id')->get()->keyBy('id');

        for ($i = 0; $i < $steps; $i++) {
            $this->spawnDueZombies($game, $zombies, $interval);

            foreach ($projectiles as $id => $projectile) {
                if ($this->hitAt($game, $zombies, $projectile->x, $projectile->y, $projectile->damage)) {
                    $projectile->delete();
                    $projectiles->forget($id);

                    continue;
                }

                [$dx, $dy] = GameMap::DIRECTIONS[$projectile->direction];

                for ($step = 0; $step < config('game.projectile_steps_per_second') * $interval; $step++) {
                    if (! $this->map->canMove($projectile->x, $projectile->y, $dx, $dy)) {
                        $projectile->delete();
                        $projectiles->forget($id);
                        break;
                    }

                    $projectile->x += $dx;
                    $projectile->y += $dy;
                    if ($this->hitAt($game, $zombies, $projectile->x, $projectile->y, $projectile->damage)) {
                        $projectile->delete();
                        $projectiles->forget($id);
                        break;
                    }
                }

                if ($projectiles->has($id)) {
                    $projectile->save();
                }
            }

            foreach (array_keys($zombies) as $key) {
                if (! isset($zombies[$key])) {
                    continue;
                }

                $zombies[$key]['attack_cooldown_seconds'] = max(0, $zombies[$key]['attack_cooldown_seconds'] - $interval);
                if (! $this->canAttack($game, $zombies[$key])) {
                    $this->moveTowardPlayer($game, $zombies[$key]);
                }

                foreach ($projectiles as $id => $projectile) {
                    if ($projectile->x == $zombies[$key]['x'] && $projectile->y == $zombies[$key]['y']) {
                        $this->hitZombie($game, $zombies, $key, $projectile->damage);
                        $projectile->delete();
                        $projectiles->forget($id);
                        if (! isset($zombies[$key])) {
                            break;
                        }
                    }
                }

                if (! isset($zombies[$key])) {
                    continue;
                }

                if ($zombies[$key]['attack_cooldown_seconds'] === 0 && $this->canAttack($game, $zombies[$key])) {
                    $game->player_health = max(0, $game->player_health - config('game.zombie_attack_damage'));
                    $zombies[$key]['attack_cooldown_seconds'] = config('game.zombie_attack_interval_seconds');
                    if ($game->player_health === 0) {
                        $game->status = 'lost';
                        break;
                    }
                }
            }

            $zombies = array_values($zombies);
            $game->zombies = $zombies;
            $game->simulated_at = $game->simulated_at->addSeconds($interval);
            if ($game->status === 'lost') {
                return;
            }
        }
    }

    private function spawnDueZombies(Game $game, array &$zombies, int $interval): void
    {
        $total = config('game.starting_zombies_per_round') + $game->round - 1;
        if ($game->zombies_spawned_in_round >= $total) {
            return;
        }

        $cooldown = $game->spawn_cooldown_seconds - $interval;
        while ($cooldown <= 0 && $game->zombies_spawned_in_round < $total) {
            $zombies[] = $this->newZombie();
            $game->zombies_spawned_in_round++;
            $cooldown += config('game.zombie_spawn_interval_seconds');
        }
        $game->spawn_cooldown_seconds = max(0, $cooldown);
    }

    private function hitAt(Game $game, array &$zombies, float $x, float $y, int $damage): bool
    {
        foreach ($zombies as $key => $zombie) {
            if ($zombie['x'] == $x && $zombie['y'] == $y) {
                $this->hitZombie($game, $zombies, $key, $damage);

                return true;
            }
        }

        return false;
    }

    private function hitZombie(Game $game, array &$zombies, int $key, int $damage): void
    {
        $zombies[$key]['health'] = max(0, $zombies[$key]['health'] - $damage);
        if ($zombies[$key]['health'] > 0) {
            return;
        }

        unset($zombies[$key]);
        $game->coins += config('game.zombie_coin_reward');
        $game->zombies_defeated_in_round++;

        if ($game->zombies_defeated_in_round >= config('game.starting_zombies_per_round') + $game->round - 1) {
            $game->round++;
            $game->zombies_defeated_in_round = 0;
            $game->zombies_spawned_in_round = 1;
            $game->spawn_cooldown_seconds = config('game.zombie_spawn_interval_seconds');
            $game->player_health = $game->player_max_health;
            $zombies[] = $this->newZombie();
        }
    }

    private function canAttack(Game $game, array $zombie): bool
    {
        $dx = $game->player_x - $zombie['x'];
        $dy = $game->player_y - $zombie['y'];
        if (abs($dx) > 1 || abs($dy) > 1) {
            return false;
        }

        return ($dx == 0 && $dy == 0)
            || $this->map->canMove($zombie['x'], $zombie['y'], (int) $dx, (int) $dy);
    }

    private function moveTowardPlayer(Game $game, array &$zombie): void
    {
        if ($zombie['x'] == $game->player_x && $zombie['y'] == $game->player_y) {
            return;
        }

        $queue = new SplQueue;
        $queue->enqueue([$zombie['x'], $zombie['y'], null, null]);
        $visited = [$zombie['x'].':'.$zombie['y'] => true];

        while (! $queue->isEmpty()) {
            [$x, $y, $firstX, $firstY] = $queue->dequeue();

            $directions = array_values(GameMap::DIRECTIONS);
            usort($directions, function (array $a, array $b) use ($game, $x, $y): int {
                $distanceA = ($x + $a[0] - $game->player_x) ** 2 + ($y + $a[1] - $game->player_y) ** 2;
                $distanceB = ($x + $b[0] - $game->player_x) ** 2 + ($y + $b[1] - $game->player_y) ** 2;

                return $distanceA <=> $distanceB;
            });

            foreach ($directions as [$dx, $dy]) {
                if (! $this->map->canMove($x, $y, $dx, $dy)) {
                    continue;
                }

                $nextX = $x + $dx;
                $nextY = $y + $dy;
                $key = $nextX.':'.$nextY;
                if (isset($visited[$key])) {
                    continue;
                }
                $visited[$key] = true;
                $stepX = $firstX ?? $nextX;
                $stepY = $firstY ?? $nextY;

                if ($nextX == $game->player_x && $nextY == $game->player_y) {
                    $zombie['x'] = $stepX;
                    $zombie['y'] = $stepY;

                    return;
                }

                $queue->enqueue([$nextX, $nextY, $stepX, $stepY]);
            }
        }
    }
}
