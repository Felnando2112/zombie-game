<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Projectile extends Model
{
    protected $fillable = ['x', 'y', 'direction', 'damage'];

    protected function casts(): array
    {
        return [
            'x' => 'float',
            'y' => 'float',
            'damage' => 'integer',
        ];
    }
}
