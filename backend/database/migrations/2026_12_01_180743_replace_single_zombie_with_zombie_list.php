<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up(): void
    {
        Schema::table('games', function (Blueprint $table) {
            $table->json('zombies')->nullable();
            $table->unsignedInteger('zombies_spawned_in_round')->default(0);
            $table->unsignedInteger('spawn_cooldown_seconds')->default(0);
        });

        DB::table('games')->orderBy('id')->chunkById(100, function ($games): void {
            foreach ($games as $game) {
                DB::table('games')->where('id', $game->id)->update([
                    'zombies' => json_encode([[
                        'id' => (string) Str::uuid(),
                        'health' => (int) $game->zombie_health,
                        'max_health' => (int) $game->zombie_max_health,
                        'x' => (float) $game->zombie_x,
                        'y' => (float) $game->zombie_y,
                        'attack_cooldown_seconds' => (int) $game->zombie_attack_cooldown_seconds,
                    ]], JSON_THROW_ON_ERROR),
                    'zombies_spawned_in_round' => $game->zombies_defeated_in_round + 1,
                    'spawn_cooldown_seconds' => config('game.zombie_spawn_interval_seconds'),
                ]);
            }
        });

        Schema::table('games', function (Blueprint $table) {
            $table->dropColumn([
                'zombie_health',
                'zombie_max_health',
                'zombie_x',
                'zombie_y',
                'zombie_attack_cooldown_seconds',
            ]);
        });
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        if (DB::table('games')->exists()) {
            throw new RuntimeException('Cannot roll back multi-zombie state while saved games exist.');
        }

        Schema::table('games', function (Blueprint $table) {
            $table->unsignedInteger('zombie_health');
            $table->unsignedInteger('zombie_max_health');
            $table->double('zombie_x');
            $table->double('zombie_y');
            $table->unsignedInteger('zombie_attack_cooldown_seconds')->default(0);
            $table->dropColumn(['zombies', 'zombies_spawned_in_round', 'spawn_cooldown_seconds']);
        });
    }
};
