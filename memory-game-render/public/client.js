const socket = io();
let myId = null;

const els = {
    username: document.getElementById('username'),
    roomList: document.getElementById('room-list-container'),
    startBtn: document.getElementById('btn-start-game'),
    lobby: document.getElementById('lobby-screen'),
    game: document.getElementById('game-screen'),
    roomInfo: document.getElementById('room-info'),
    playersList: document.getElementById('players-list'),
    status: document.getElementById('status-msg'),
    waitingArea: document.getElementById('waiting-area'),
    playerCount: document.getElementById('player-count'),
    board: document.getElementById('board-area'),
    result: document.getElementById('result-modal'),
    resActions: document.getElementById('res-actions'),
    resMsg: document.getElementById('res-msg')
};

const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
function beep(f, type='sine') {
    if(audioCtx.state === 'suspended') audioCtx.resume();
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = type;
    o.frequency.value = f;
    o.connect(g); g.connect(audioCtx.destination);
    o.start(); 
    g.gain.exponentialRampToValueAtTime(0.00001, audioCtx.currentTime + 0.15);
    o.stop(audioCtx.currentTime + 0.15);
}

// ロビー
document.getElementById('btn-refresh').onclick = () => {
    socket.emit('reqRoomList');
    const btn = document.getElementById('btn-refresh');
    btn.style.transform = "rotate(360deg)";
    setTimeout(() => btn.style.transform = "rotate(0deg)", 300);
};

document.getElementById('btn-create').onclick = () => {
    const name = els.username.value || 'ホスト';
    const rid = document.getElementById('create-room-id').value;
    const pair = document.getElementById('pair-count').value;
    const layout = document.getElementById('layout').value;
    if(!rid) return alert("部屋IDを入力してください");
    socket.emit('createRoom', { name, roomId: rid, config: { pairCount: pair, layout: layout } });
};

document.getElementById('btn-join').onclick = () => {
    const rid = document.getElementById('join-room-id').value;
    joinRoom(rid);
};

window.joinRoom = (roomId) => {
    if(!roomId) return alert("IDがありません");
    const name = els.username.value || 'ゲスト';
    socket.emit('joinRoom', { name, roomId });
};

// ゲーム
els.startBtn.onclick = () => {
    beep(800, 'square');
    socket.emit('startGame');
};

document.getElementById('btn-quit').onclick = () => {
    if(confirm("戦線から離脱しますか？")) {
        socket.emit('quitGame');
        location.reload();
    }
};

// Socket
socket.on('connect', () => { 
    myId = socket.id; 
    socket.emit('reqRoomList');
});
socket.on('errorMsg', (msg) => alert("エラー: " + msg));

socket.on('roomListUpdate', (list) => {
    els.roomList.innerHTML = '';
    if (list.length === 0) {
        els.roomList.innerHTML = '<div style="color:#666; padding:10px;">稼働中のルームなし</div>';
        return;
    }
    list.forEach(room => {
        const div = document.createElement('div');
        div.className = 'room-item';
        const isFull = room.count >= 4;
        const isPlaying = room.status === 'playing';
        const label = isPlaying ? '進行中' : (isFull ? '満員' : '待機中');
        const disabled = isPlaying || isFull ? 'disabled' : '';
        div.innerHTML = `
            <div class="room-info">
                <strong>${room.id}</strong> <span style="font-size:0.8em; color:#888;">// ホスト: ${room.host}</span><br>
                <span style="color:${isPlaying ? 'var(--neon-pink)' : 'var(--neon-cyan)'}">● ${label}</span> (${room.count}/4)
            </div>
            <button class="join-btn" ${disabled} onclick="joinRoom('${room.id}')">参加</button>
        `;
        els.roomList.appendChild(div);
    });
});

socket.on('hostChanged', (newHostId) => {
    if (newHostId === myId) {
        // 自分が新ホストになったら音でお知らせ
        beep(600, 'square');
        setTimeout(() => beep(800, 'square'), 100);
    }
});

socket.on('gameState', (state) => {
    if (!state || !state.roomId) return;
    els.lobby.classList.add('hidden');
    els.game.classList.remove('hidden');
    render(state);
});

function render(state) {
    els.roomInfo.textContent = state.roomId;
    els.playerCount.textContent = state.players.length;

    // プレイヤーリスト
    els.playersList.innerHTML = '';
    state.players.forEach(p => {
        const div = document.createElement('div');
        div.className = 'p-card';
        if (state.turnPlayerId === p.id && state.status === 'playing') div.classList.add('active');
        // ホストならマークをつける
        const hostMark = (p.id === state.hostId) ? '<span style="color:var(--neon-pink); font-size:0.8em;">★</span> ' : '';
        div.innerHTML = `<div class="p-name">${hostMark}${p.name}</div><div class="p-score">${p.score}</div>`;
        els.playersList.appendChild(div);
    });

    // 待機中
    if (state.status === 'waiting') {
        els.waitingArea.classList.remove('hidden');
        els.status.textContent = "待機中";
        els.status.style.color = "#aaa";
        els.board.innerHTML = '';
        els.result.classList.add('hidden');

        // ホストなら開始ボタン表示
        if (state.hostId === myId && state.players.length >= 2) {
            els.startBtn.classList.remove('hidden');
            els.startBtn.textContent = `ゲーム開始 (${state.players.length}/4)`;
        } else if (state.hostId === myId) {
            els.startBtn.classList.remove('hidden');
            els.startBtn.textContent = "参加者待ち...";
            // 1人では押せないように見えるが、押してもサーバー側で弾かれるのでOK
        } else {
            els.startBtn.classList.add('hidden');
        }
        return;
    } else {
        els.waitingArea.classList.add('hidden');
    }

    // ゲーム中
    if (state.status === 'playing') {
        els.result.classList.add('hidden');
        if (state.turnPlayerId === myId) {
            els.status.textContent = "あなたのターン";
            els.status.style.color = "var(--neon-green)";
        } else {
            const tp = state.players.find(p => p.id === state.turnPlayerId);
            els.status.textContent = `${tp ? tp.name : '相手'} のターン`;
            els.status.style.color = "#fff";
        }
    }

    // ボード
    els.board.innerHTML = '';
    const isScatter = state.config.layout === 'scatter';
    els.board.className = isScatter ? 'game-board scatter-layout' : 'game-board grid-layout';

    state.cards.forEach((card, i) => {
        const div = document.createElement('div');
        div.className = 'card' + (card.isFlipped || card.isMatched ? ' flipped' : '');
        if (isScatter && card.style) {
            const row = Math.floor(i / 4);
            const col = i % 4;
            const top = row * 110 + 20 + (card.style.y || 0);
            const left = col * 80 + 20 + (card.style.x || 0);
            div.style.top = top + 'px';
            div.style.left = left + 'px';
            div.style.transform = `rotate(${card.style.r || 0}deg)`;
        }
        div.onclick = () => {
            if (state.status === 'playing' && !card.isFlipped && !card.isMatched) {
                beep(1200, 'sawtooth');
                socket.emit('flipCard', i);
            }
        };
        div.innerHTML = `<div class="card-inner"><div class="c-face c-front">${card.value}</div><div class="c-face c-back"></div></div>`;
        els.board.appendChild(div);
    });

    // リザルト（★修正：全員に再起動ボタンを表示）
    if (state.status === 'result') {
        let maxScore = -1;
        state.players.forEach(p => { if (p.score > maxScore) maxScore = p.score; });
        const winners = state.players.filter(p => p.score === maxScore);
        els.resMsg.textContent = winners.map(w => w.name).join(' & ') + " の勝利！";
        
        els.resActions.innerHTML = '';
        
        // 【重要】全員が再起動ボタンを押せるように変更
        const btn = document.createElement('button');
        btn.className = "neon-btn btn-primary";
        btn.textContent = "再起動（もう一度）";
        btn.onclick = () => socket.emit('restartGame');
        els.resActions.appendChild(btn);
        
        const quit = document.createElement('button');
        quit.className = "neon-btn btn-danger";
        quit.textContent = "切断（退出）";
        quit.onclick = () => { socket.emit('quitGame'); location.reload(); };
        els.resActions.appendChild(quit);

        els.result.classList.remove('hidden');
    }
}