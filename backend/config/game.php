<?php

return [
    'starting_player_health' => 100,
    'starting_player_x' => 0,
    'starting_player_y' => 0,
    'starting_zombie_health' => 10,
    'starting_zombie_x' => 5,
    'starting_zombie_y' => 0,
    'base_damage' => 1,
    'weapons' => [
        'pistol' => ['interval_ms' => 500],
        'smg' => ['interval_ms' => 200],
        'shotgun' => ['interval_ms' => 1000],
    ],
    'damage_upgrade_base_cost' => 30,
    'damage_upgrade_cost_increment' => 60,
    'heartbeat_timeout_seconds' => 15,
    'zombie_move_interval_seconds' => 1,
    'zombie_spawn_interval_seconds' => 1,
    'zombie_attack_interval_seconds' => 1,
    'zombie_attack_damage' => 10,
    'projectile_steps_per_second' => 2,
    'starting_zombies_per_round' => 1,
    'zombie_coin_reward' => 10,
    'map' => [
        'width' => 20,
        'height' => 20,
        'obstacles' => [
            ['x' => 8, 'y' => 2, 'width' => 2, 'height' => 6],
            ['x' => 3, 'y' => 10, 'width' => 7, 'height' => 2],
        ],
    ],
];
