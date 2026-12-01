<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Run the migrations.
     */
    public function up(): void
    {
        Schema::create('games', function (Blueprint $table) {
            $table->id();
            $table->foreignId('user_id')->unique()->constrained()->cascadeOnDelete();
            $table->unsignedInteger('round')->default(1);
            $table->string('status')->default('active');
            $table->unsignedBigInteger('coins')->default(0);
            $table->unsignedInteger('damage_upgrade_level')->default(0);
            $table->unsignedInteger('player_health');
            $table->unsignedInteger('player_max_health');
            $table->double('player_x');
            $table->double('player_y');
            $table->unsignedInteger('zombie_health');
            $table->unsignedInteger('zombie_max_health');
            $table->double('zombie_x');
            $table->double('zombie_y');
            $table->timestamps();
        });
    }

    /**
     * Reverse the migrations.
     */
    public function down(): void
    {
        Schema::dropIfExists('games');
    }
};
