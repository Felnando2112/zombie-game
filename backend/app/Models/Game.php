<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;

class Game extends Model
{
    protected $fillable = [
        'round',
        'status',
        'coins',
        'damage_upgrade_level',
        'zombies_defeated_in_round',
        'zombies_spawned_in_round',
        'spawn_cooldown_seconds',
        'zombies',
        'player_health',
        'player_max_health',
        'player_x',
        'player_y',
        'player_facing',
        'weapon',
        'next_attack_at_ms',
        'last_heartbeat_at',
        'simulated_at',
    ];

    protected function casts(): array
    {
        return [
            'round' => 'integer',
            'coins' => 'integer',
            'damage_upgrade_level' => 'integer',
            'zombies_defeated_in_round' => 'integer',
            'zombies_spawned_in_round' => 'integer',
            'spawn_cooldown_seconds' => 'integer',
            'zombies' => 'array',
            'player_health' => 'integer',
            'player_max_health' => 'integer',
            'player_x' => 'float',
            'player_y' => 'float',
            'next_attack_at_ms' => 'integer',
            'last_heartbeat_at' => 'immutable_datetime',
            'simulated_at' => 'immutable_datetime',
        ];
    }

    public function projectiles(): HasMany
    {
        return $this->hasMany(Projectile::class);
    }
}
