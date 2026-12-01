'use strict';

const ui = Object.fromEntries([
    'message', 'auth', 'game', 'login-form', 'login-email', 'login-password',
    'register-form', 'register-name', 'register-email', 'register-password',
    'round', 'health', 'coins', 'damage', 'zombie-count', 'game-status',
    'map', 'fire', 'upgrade', 'pause', 'resume', 'restart', 'logout',
].map(id => [id, document.getElementById(id)]));

const canvas = ui.map;
const context = canvas.getContext('2d');
let user = null;
let game = null;
let queue = Promise.resolve();
let queued = 0;
let movePending = false;
let moveTimer = null;
const keys = new Set();

class ApiError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

function showError(error) {
    ui.message.textContent = error instanceof Error ? error.message : String(error);
    if (error instanceof ApiError && error.status === 401) {
        user = null;
        game = null;
        ui.auth.hidden = false;
        ui.game.hidden = true;
        clearMovement();
    }
}

function csrfToken() {
    const cookie = document.cookie.split('; ').find(value => value.startsWith('XSRF-TOKEN='));
    if (!cookie) throw new Error('Missing CSRF cookie. Reload the page and sign in again.');
    return decodeURIComponent(cookie.slice('XSRF-TOKEN='.length));
}

async function request(path, body) {
    const options = { credentials: 'same-origin', headers: { Accept: 'application/json' } };
    if (body !== undefined) {
        options.method = 'POST';
        options.headers['Content-Type'] = 'application/json';
        options.headers['X-XSRF-TOKEN'] = csrfToken();
        options.body = JSON.stringify(body);
    }
    const response = await fetch(path, options);
    const data = response.status === 204 ? null : await response.json();
    if (!response.ok) throw new ApiError(response.status, data?.message || `Request failed (${response.status}).`);
    return data;
}

async function refreshCsrf() {
    await request('/sanctum/csrf-cookie');
}

function actionId() {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function schedule(task, skipIfBusy = false) {
    if (skipIfBusy && queued > 0) return false;
    if (queued >= 12) {
        showError(new Error('Too many queued actions. Wait for the server.'));
        return false;
    }
    queued++;
    const run = queue.then(task);
    queue = run.catch(showError).finally(() => { queued--; });
    return true;
}

async function updateGame() {
    if (!user) return;
    game = await request('/api/game');
    render();
}

async function gameAction(path, extra = {}) {
    if (!user || !game) return;
    try {
        game = await request(`/api/game/${path}`, { action_id: actionId(), ...extra });
        ui.message.textContent = '';
        render();
    } catch (error) {
        if (error instanceof ApiError && error.status === 409) await updateGame();
        throw error;
    }
}

async function enterGame(account) {
    user = account;
    await updateGame();
    ui.auth.hidden = true;
    ui.game.hidden = false;
    ui.message.textContent = '';
}

async function authenticate(path, data) {
    await refreshCsrf();
    const account = await request(path, data);
    await refreshCsrf();
    await enterGame(account);
}

ui['login-form'].addEventListener('submit', event => {
    event.preventDefault();
    schedule(() => authenticate('/api/login', {
        email: ui['login-email'].value,
        password: ui['login-password'].value,
    }));
});

ui['register-form'].addEventListener('submit', event => {
    event.preventDefault();
    schedule(() => authenticate('/api/register', {
        name: ui['register-name'].value,
        email: ui['register-email'].value,
        password: ui['register-password'].value,
        password_confirmation: ui['register-password'].value,
    }));
});

function screen(x, y) {
    return [canvas.width / 2 + (x - y) * 16, 24 + (x + y) * 8];
}

function tile(x, y, color) {
    const [sx, sy] = screen(x, y);
    context.beginPath();
    context.moveTo(sx, sy - 8);
    context.lineTo(sx + 16, sy);
    context.lineTo(sx, sy + 8);
    context.lineTo(sx - 16, sy);
    context.closePath();
    context.fillStyle = color;
    context.fill();
    context.strokeStyle = '#294032';
    context.stroke();
}

function marker(x, y, color, label) {
    const [sx, sy] = screen(x, y);
    context.beginPath();
    context.arc(sx, sy - 6, 8, 0, Math.PI * 2);
    context.fillStyle = color;
    context.fill();
    if (label) {
        context.fillStyle = '#fff';
        context.font = 'bold 10px sans-serif';
        context.textAlign = 'center';
        context.fillText(label, sx, sy - 3);
    }
}

function drawMap() {
    context.clearRect(0, 0, canvas.width, canvas.height);
    const { width, height, obstacles } = game.map;
    for (let sum = 0; sum < width + height - 1; sum++) {
        for (let x = 0; x < width; x++) {
            const y = sum - x;
            if (y < 0 || y >= height) continue;
            const blocked = obstacles.some(o => x >= o.x && x < o.x + o.width && y >= o.y && y < o.y + o.height);
            tile(x, y, blocked ? '#806a4d' : '#1c3424');
        }
    }
    const groups = new Map();
    for (const zombie of game.zombies) {
        const key = `${zombie.x},${zombie.y}`;
        const group = groups.get(key) || { x: zombie.x, y: zombie.y, count: 0 };
        group.count++;
        groups.set(key, group);
    }
    for (const zombie of groups.values()) marker(zombie.x, zombie.y, '#c94b46', zombie.count > 1 ? String(zombie.count) : '');
    for (const projectile of game.projectiles) marker(projectile.x, projectile.y, '#f2cf57', '');
    marker(game.player.x, game.player.y, '#63cc80', 'P');
}

function render() {
    if (!game) return;
    ui.round.textContent = `Round ${game.round}: ${game.zombies_defeated_in_round}/${game.zombies_in_round} defeated`;
    ui.health.textContent = `Health ${game.player.health}/${game.player.max_health}`;
    ui.coins.textContent = `Coins ${game.coins}`;
    ui.damage.textContent = `Damage ${game.damage}; facing ${game.player.facing.replaceAll('_', ' ')}`;
    ui['zombie-count'].textContent = `Zombies alive ${game.zombies.length}`;
    ui['game-status'].textContent = `Status ${game.status}`;
    ui.upgrade.textContent = `Upgrade damage (${game.next_damage_upgrade_cost} coins)`;
    ui.fire.disabled = game.status !== 'active';
    ui.upgrade.disabled = game.status !== 'active' || game.coins < game.next_damage_upgrade_cost;
    ui.pause.disabled = game.status !== 'active';
    ui.resume.disabled = game.status !== 'paused';
    ui.restart.disabled = game.status !== 'lost';
    if (game.status !== 'active') clearMovement();
    drawMap();
}

function direction() {
    const north = keys.has('w') || keys.has('arrowup');
    const south = keys.has('s') || keys.has('arrowdown');
    const west = keys.has('a') || keys.has('arrowleft');
    const east = keys.has('d') || keys.has('arrowright');
    const y = Number(south) - Number(north);
    const x = Number(east) - Number(west);
    if (!x && !y) return null;
    const vertical = y < 0 ? 'north' : y > 0 ? 'south' : '';
    const horizontal = x < 0 ? 'west' : x > 0 ? 'east' : '';
    return [vertical, horizontal].filter(Boolean).join('_');
}

function move() {
    const next = direction();
    if (!next || !game || game.status !== 'active' || movePending) return;
    movePending = true;
    if (!schedule(async () => {
        try {
            await gameAction('move', { direction: next });
        } finally {
            movePending = false;
        }
    })) movePending = false;
}

function clearMovement() {
    keys.clear();
    if (moveTimer !== null) clearInterval(moveTimer);
    moveTimer = null;
}

window.addEventListener('keydown', event => {
    if (event.target instanceof HTMLInputElement || !user || !game || game.status !== 'active') return;
    const key = event.key.toLowerCase();
    if (!['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) return;
    event.preventDefault();
    if (keys.has(key)) return;
    keys.add(key);
    move();
    if (moveTimer === null) moveTimer = setInterval(move, 250);
});

window.addEventListener('keyup', event => {
    keys.delete(event.key.toLowerCase());
    if (keys.size === 0) clearMovement();
});
window.addEventListener('blur', clearMovement);

function fire() {
    if (game?.status === 'active') schedule(() => gameAction('attack'));
}
canvas.addEventListener('pointerdown', () => { canvas.focus(); fire(); });
ui.fire.addEventListener('click', fire);
ui.upgrade.addEventListener('click', () => schedule(() => gameAction('upgrades/damage')));
ui.pause.addEventListener('click', () => schedule(() => gameAction('pause')));
ui.resume.addEventListener('click', () => schedule(() => gameAction('resume')));
ui.restart.addEventListener('click', () => schedule(() => gameAction('restart')));
ui.logout.addEventListener('click', () => schedule(async () => {
    await request('/api/logout', {});
    user = null;
    game = null;
    clearMovement();
    ui.auth.hidden = false;
    ui.game.hidden = true;
    ui.message.textContent = '';
}));

setInterval(() => {
    if (user && game) schedule(updateGame, true);
}, 500);
setInterval(() => {
    if (user && game?.status === 'active') schedule(() => gameAction('heartbeat'));
}, 5000);

schedule(async () => {
    await refreshCsrf();
    try {
        await enterGame(await request('/api/user'));
    } catch (error) {
        if (!(error instanceof ApiError) || error.status !== 401) throw error;
    }
});
