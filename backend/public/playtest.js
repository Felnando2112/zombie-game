'use strict';

const ui = Object.fromEntries([
    'message', 'auth', 'game', 'login-form', 'login-email', 'login-password',
    'register-form', 'register-name', 'register-email', 'register-password',
    'round', 'health', 'coins', 'damage', 'zombie-count', 'game-status',
    'map', 'weapon', 'fire', 'upgrade', 'pause', 'resume', 'restart', 'logout',
    'settings', 'settings-panel', 'settings-title', 'settings-close', 'controls-message',
    'controls-list', 'controls-cancel', 'controls-reset',
].map(id => [id, document.getElementById(id)]));

const controlDefinitions = {
    north: { label: 'Move north', defaults: ['KeyW', 'ArrowUp'] },
    south: { label: 'Move south', defaults: ['KeyS', 'ArrowDown'] },
    west: { label: 'Move west', defaults: ['KeyA', 'ArrowLeft'] },
    east: { label: 'Move east', defaults: ['KeyD', 'ArrowRight'] },
    fire: { label: 'Fire', defaults: ['Space', null] },
    pistol: { label: 'Select pistol', defaults: ['Digit1', null] },
    smg: { label: 'Select SMG', defaults: ['Digit2', null] },
    shotgun: { label: 'Select shotgun', defaults: ['Digit3', null] },
    upgrade: { label: 'Upgrade damage', defaults: ['KeyU', null] },
    pause: { label: 'Pause', defaults: ['KeyP', null] },
    resume: { label: 'Resume', defaults: ['KeyR', null] },
    restart: { label: 'Restart after loss', defaults: ['KeyN', null] },
};
const controlsStorageKey = 'zombie-playtest-controls-v1';

const canvas = ui.map;
const context = canvas.getContext('2d');
let user = null;
let game = null;
let queue = Promise.resolve();
let queued = 0;
let movePending = false;
let moveTimer = null;
let firePending = false;
let fireTimer = null;
const keys = new Set();
const fireSources = new Set();
let capturing = null;
let controlsLoadError = null;
let controls = loadControls();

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
        stopFiring();
        ui['settings-panel'].hidden = true;
        capturing = null;
    }
}

function defaultControls() {
    return Object.fromEntries(Object.entries(controlDefinitions).map(([action, definition]) => [action, [...definition.defaults]]));
}

function validControls(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const actions = Object.keys(controlDefinitions);
    if (Object.keys(value).length !== actions.length) return false;
    const used = new Set();
    return actions.every(action => Array.isArray(value[action]) && value[action].length === 2
        && value[action].every(code => {
            if (code === null) return true;
            if (typeof code !== 'string' || !code || code === 'Unidentified' || code.length > 80 || used.has(code)) return false;
            used.add(code);
            return true;
        }));
}

function loadControls() {
    try {
        const saved = localStorage.getItem(controlsStorageKey);
        if (saved === null) return defaultControls();
        const parsed = JSON.parse(saved);
        if (!validControls(parsed)) throw new Error('Saved controls are invalid.');
        return parsed;
    } catch (error) {
        controlsLoadError = `Could not load saved controls: ${error.message} Using defaults.`;
        ui['controls-message'].textContent = controlsLoadError;
        ui.message.textContent = controlsLoadError;
        return defaultControls();
    }
}

function saveControls(next) {
    try {
        localStorage.setItem(controlsStorageKey, JSON.stringify(next));
        controls = next;
        if (ui.message.textContent === controlsLoadError) ui.message.textContent = '';
        controlsLoadError = null;
        return true;
    } catch (error) {
        ui['controls-message'].textContent = `Could not save controls: ${error.message}`;
        return false;
    }
}

function keyLabel(code) {
    if (code === null) return 'Unassigned';
    if (code === 'Space') return 'Space';
    return code.replace(/^Key([A-Z])$/, '$1').replace(/^Digit([0-9])$/, '$1').replace(/^Arrow/, '');
}

function renderControls(focusAction = null, focusIndex = null) {
    ui['controls-list'].replaceChildren();
    for (const [action, definition] of Object.entries(controlDefinitions)) {
        const row = document.createElement('div');
        row.className = 'control-row';
        const label = document.createElement('strong');
        label.textContent = definition.label;
        row.append(label);
        controls[action].forEach((code, index) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = keyLabel(code);
            button.setAttribute('aria-label', `${definition.label}, key ${index + 1}: ${keyLabel(code)}`);
            button.addEventListener('click', () => {
                capturing = { action, index };
                ui['controls-message'].textContent = `Press a key for ${definition.label}.`;
                ui['controls-cancel'].hidden = false;
            });
            row.append(button);
            const clear = document.createElement('button');
            clear.type = 'button';
            clear.textContent = 'Clear';
            clear.disabled = code === null;
            clear.setAttribute('aria-label', `Clear ${definition.label}, key ${index + 1}`);
            clear.addEventListener('click', () => {
                const next = Object.fromEntries(Object.entries(controls).map(([name, bindings]) => [name, [...bindings]]));
                next[action][index] = null;
                if (saveControls(next)) {
                    capturing = null;
                    ui['controls-cancel'].hidden = true;
                    ui['controls-message'].textContent = `${definition.label} binding cleared.`;
                    renderControls(action, index);
                }
            });
            row.append(clear);
            if (action === focusAction && index === focusIndex) {
                setTimeout(() => button.focus(), 0);
            }
        });
        ui['controls-list'].append(row);
    }
}

function captureControl(event) {
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    const { action, index } = capturing;
    const code = event.code;
    if (!code || code === 'Unidentified' || code.length > 80) {
        ui['controls-message'].textContent = 'This key cannot be identified by the browser. Choose another key.';
        return;
    }
    for (const [other, bindings] of Object.entries(controls)) {
        if (bindings.some((binding, slot) => binding === code && (other !== action || slot !== index))) {
            ui['controls-message'].textContent = `${keyLabel(code)} is already assigned to ${controlDefinitions[other].label}.`;
            return;
        }
    }
    const next = Object.fromEntries(Object.entries(controls).map(([name, bindings]) => [name, [...bindings]]));
    next[action][index] = code;
    if (!saveControls(next)) return;
    capturing = null;
    ui['controls-cancel'].hidden = true;
    ui['controls-message'].textContent = `${controlDefinitions[action].label} assigned to ${keyLabel(code)}.`;
    renderControls(action, index);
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
        ui.message.textContent = controlsLoadError || '';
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
    ui.message.textContent = controlsLoadError || '';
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
    ui.weapon.value = game.weapon;
    ui.weapon.disabled = game.status !== 'active';
    ui.upgrade.textContent = `Upgrade damage (${game.next_damage_upgrade_cost} coins)`;
    ui.fire.disabled = game.status !== 'active';
    ui.upgrade.disabled = game.status !== 'active' || game.coins < game.next_damage_upgrade_cost;
    ui.pause.disabled = game.status !== 'active';
    ui.resume.disabled = game.status !== 'paused';
    ui.restart.disabled = game.status !== 'lost';
    if (game.status !== 'active') {
        clearMovement();
        stopFiring();
    }
    drawMap();
}

function direction() {
    const down = action => controls[action].some(code => code !== null && keys.has(code));
    const north = down('north');
    const south = down('south');
    const west = down('west');
    const east = down('east');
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
    if (capturing) {
        captureControl(event);
        return;
    }
    if ((!ui['settings-panel'].hidden && event.code === 'Tab' && ui['settings-panel'].contains(event.target))
        || event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement
        || (event.target instanceof HTMLButtonElement && ['Space', 'Enter'].includes(event.code)) || !user || !game) return;
    const action = Object.keys(controls).find(name => controls[name].includes(event.code));
    if (!action) return;
    event.preventDefault();
    if (event.repeat) return;
    if (['north', 'south', 'west', 'east'].includes(action)) {
        if (game.status !== 'active' || keys.has(event.code)) return;
        keys.add(event.code);
        move();
        if (moveTimer === null) moveTimer = setInterval(move, 250);
    } else if (action === 'fire') {
        if (game.status !== 'active') return;
        holdFire(`key:${event.code}`);
    } else if (['pistol', 'smg', 'shotgun'].includes(action)) {
        if (game.status === 'active') selectWeapon(action);
    } else {
        ui[action].click();
    }
});

window.addEventListener('keyup', event => {
    keys.delete(event.code);
    if (keys.size === 0) clearMovement();
    releaseFire(`key:${event.code}`);
});
window.addEventListener('blur', () => {
    clearMovement();
    stopFiring();
});

function stopFiring() {
    fireSources.clear();
    if (fireTimer !== null) clearTimeout(fireTimer);
    fireTimer = null;
}

function releaseFire(source) {
    fireSources.delete(source);
    if (fireSources.size === 0) {
        if (fireTimer !== null) clearTimeout(fireTimer);
        fireTimer = null;
    }
}

function holdFire(source) {
    const alreadyFiring = fireSources.size > 0;
    fireSources.add(source);
    if (!alreadyFiring) fire();
}

function fire() {
    if (game?.status !== 'active' || firePending) return;
    firePending = true;
    if (!schedule(async () => {
        try {
            await gameAction('attack');
        } finally {
            firePending = false;
            if (fireSources.size > 0 && game?.status === 'active') {
                fireTimer = setTimeout(fire, game.weapons[game.weapon].interval_ms);
            }
        }
    })) firePending = false;
}

function startFiring(event) {
    if (event.button !== 0 || game?.status !== 'active') return;
    event.preventDefault();
    holdFire(`pointer:${event.pointerId}`);
}

canvas.addEventListener('pointerdown', event => {
    canvas.focus();
    startFiring(event);
});
ui.fire.addEventListener('pointerdown', startFiring);
ui.fire.addEventListener('click', event => { if (event.detail === 0) fire(); });
window.addEventListener('pointerup', event => releaseFire(`pointer:${event.pointerId}`));
window.addEventListener('pointercancel', event => releaseFire(`pointer:${event.pointerId}`));
function selectWeapon(weapon) {
    schedule(() => gameAction('weapon', { weapon }));
}
ui.weapon.addEventListener('change', () => selectWeapon(ui.weapon.value));
ui.upgrade.addEventListener('click', () => schedule(() => gameAction('upgrades/damage')));
ui.pause.addEventListener('click', () => schedule(() => gameAction('pause')));
ui.resume.addEventListener('click', () => schedule(() => gameAction('resume')));
ui.restart.addEventListener('click', () => schedule(() => gameAction('restart')));
ui.settings.addEventListener('click', () => {
    clearMovement();
    stopFiring();
    capturing = null;
    ui['controls-cancel'].hidden = true;
    ui['settings-panel'].hidden = false;
    renderControls();
    ui['settings-title'].focus();
});
ui['settings-close'].addEventListener('click', () => {
    capturing = null;
    ui['controls-cancel'].hidden = true;
    ui['settings-panel'].hidden = true;
    canvas.focus();
});
ui['controls-cancel'].addEventListener('click', () => {
    capturing = null;
    ui['controls-cancel'].hidden = true;
    ui['controls-message'].textContent = 'Key capture cancelled.';
});
ui['controls-reset'].addEventListener('click', () => {
    if (!saveControls(defaultControls())) return;
    capturing = null;
    ui['controls-cancel'].hidden = true;
    ui['controls-message'].textContent = 'Controls reset to defaults.';
    renderControls();
});
ui.logout.addEventListener('click', () => schedule(async () => {
    await request('/api/logout', {});
    user = null;
    game = null;
    clearMovement();
    stopFiring();
    ui['settings-panel'].hidden = true;
    capturing = null;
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
