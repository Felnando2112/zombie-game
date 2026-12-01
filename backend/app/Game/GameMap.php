<?php

namespace App\Game;

class GameMap
{
    public const DIRECTIONS = [
        'north' => [0, -1],
        'north_east' => [1, -1],
        'east' => [1, 0],
        'south_east' => [1, 1],
        'south' => [0, 1],
        'south_west' => [-1, 1],
        'west' => [-1, 0],
        'north_west' => [-1, -1],
    ];

    public function canMove(float $x, float $y, int $dx, int $dy): bool
    {
        if (! $this->isOpen($x + $dx, $y + $dy)) {
            return false;
        }

        return $dx === 0 || $dy === 0
            || ($this->isOpen($x + $dx, $y) && $this->isOpen($x, $y + $dy));
    }

    private function isOpen(float $x, float $y): bool
    {
        $map = config('game.map');
        if ($x < 0 || $y < 0 || $x >= $map['width'] || $y >= $map['height']) {
            return false;
        }

        foreach ($map['obstacles'] as $obstacle) {
            if ($x >= $obstacle['x'] && $x < $obstacle['x'] + $obstacle['width']
                && $y >= $obstacle['y'] && $y < $obstacle['y'] + $obstacle['height']) {
                return false;
            }
        }

        return true;
    }
}
