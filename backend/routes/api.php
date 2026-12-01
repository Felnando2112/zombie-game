<?php

use App\Http\Controllers\AuthController;
use App\Http\Controllers\GameController;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;

Route::middleware('web')->group(function () {
    Route::middleware('throttle:5,1')->group(function () {
        Route::post('/register', [AuthController::class, 'register']);
        Route::post('/login', [AuthController::class, 'login']);
    });

    Route::middleware('auth:sanctum')->group(function () {
        Route::get('/user', fn (Request $request) => $request->user());
        Route::get('/game', [GameController::class, 'show']);
        Route::post('/game/move', [GameController::class, 'move'])->middleware('throttle:600,1');
        Route::post('/game/attack', [GameController::class, 'attack'])->middleware('throttle:600,1');
        Route::post('/game/weapon', [GameController::class, 'selectWeapon'])->middleware('throttle:600,1');
        Route::post('/game/upgrades/damage', [GameController::class, 'upgradeDamage'])->middleware('throttle:600,1');
        Route::post('/game/pause', [GameController::class, 'pause'])->middleware('throttle:600,1');
        Route::post('/game/resume', [GameController::class, 'resume'])->middleware('throttle:600,1');
        Route::post('/game/heartbeat', [GameController::class, 'heartbeat'])->middleware('throttle:600,1');
        Route::post('/game/restart', [GameController::class, 'restart'])->middleware('throttle:600,1');
        Route::post('/logout', [AuthController::class, 'logout']);
    });
});
