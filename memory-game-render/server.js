const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static(path.join(__dirname, 'public')));

const rooms = {};
const EMOJIS = ['🚀', '🌟', '🌙', '⚡', '🔥', '💎', '🍀', '🎵', '🍎', '🚗', '👻', '👑'];

io.on('connection', (socket) => {
    // 接続時にリスト送信
    socket.emit('roomListUpdate', getRoomList());
    socket.on('reqRoomList', () => socket.emit('roomListUpdate', getRoomList()));

    // 1. 部屋作成
    socket.on('createRoom', ({ name, roomId, config }) => {
        if (!roomId || rooms[roomId]) {
            socket.emit('errorMsg', 'その部屋IDは無効か、既に使用されています');
            return;
        }

        rooms[roomId] = {
            id: roomId,
            players: [],
            cards: [],
            config: config,
            status: 'waiting',
            turnIndex: 0,
            flippedCards: [],
            hostId: socket.id // 作成者が最初のホスト
        };

        joinRoom(socket, roomId, name);
    });

    // 2. 部屋参加
    socket.on('joinRoom', ({ name, roomId }) => {
        if (!rooms[roomId]) return socket.emit('errorMsg', '部屋が見つかりません');
        if (rooms[roomId].status !== 'waiting') return socket.emit('errorMsg', 'ゲーム進行中です');
        if (rooms[roomId].players.length >= 4) return socket.emit('errorMsg', '満員です');
        
        joinRoom(socket, roomId, name);
    });

    function joinRoom(socket, roomId, name) {
        const room = rooms[roomId];
        const safeName = name || `Guest-${socket.id.slice(0, 4)}`;

        room.players.push({ id: socket.id, name: safeName, score: 0 });
        socket.join(roomId);
        socket.data.roomId = roomId;

        io.to(roomId).emit('gameState', getPublicState(roomId));
        io.emit('roomListUpdate', getRoomList());
    }

    // 3. ゲーム開始（ホストのみ）
    socket.on('startGame', () => {
        const roomId = socket.data.roomId;
        if (!roomId || !rooms[roomId]) return;
        const room = rooms[roomId];

        if (socket.id !== room.hostId) return; 
        if (room.players.length < 2) return;

        initGame(roomId);
        io.emit('roomListUpdate', getRoomList());
    });

    function initGame(roomId) {
        const room = rooms[roomId];
        room.status = 'playing';
        room.turnIndex = 0;
        room.players.forEach(p => p.score = 0);
        room.flippedCards = [];

        const count = parseInt(room.config.pairCount) || 8;
        const selected = EMOJIS.slice(0, count);
        const deck = [...selected, ...selected];
        
        room.cards = deck
            .sort(() => Math.random() - 0.5)
            .map(val => ({
                value: val,
                isFlipped: false,
                isMatched: false,
                style: room.config.layout === 'scatter' ? {
                    x: Math.random() * 20 - 10,
                    y: Math.random() * 20 - 10,
                    r: Math.random() * 60 - 30
                } : {}
            }));
        
        io.to(roomId).emit('gameState', getPublicState(roomId));
    }

    // 4. カード操作
    socket.on('flipCard', (index) => {
        const roomId = socket.data.roomId;
        if (!roomId || !rooms[roomId]) return;
        const room = rooms[roomId];

        if (room.status !== 'playing') return;
        const currentPlayer = room.players[room.turnIndex];
        if (!currentPlayer || currentPlayer.id !== socket.id) return;
        if (room.flippedCards.length >= 2) return;
        if (room.cards[index].isFlipped || room.cards[index].isMatched) return;

        room.cards[index].isFlipped = true;
        room.flippedCards.push(index);
        io.to(roomId).emit('gameState', getPublicState(roomId));

        if (room.flippedCards.length === 2) {
            const [i1, i2] = room.flippedCards;
            const match = room.cards[i1].value === room.cards[i2].value;

            setTimeout(() => {
                if (match) {
                    room.cards[i1].isMatched = true;
                    room.cards[i2].isMatched = true;
                    room.players[room.turnIndex].score++;
                    if (room.cards.every(c => c.isMatched)) room.status = 'result';
                } else {
                    room.cards[i1].isFlipped = false;
                    room.cards[i2].isFlipped = false;
                    room.turnIndex = (room.turnIndex + 1) % room.players.length;
                }
                room.flippedCards = [];
                io.to(roomId).emit('gameState', getPublicState(roomId));
            }, 1000);
        }
    });

    // 5. 再戦（誰でもOKに変更）
    socket.on('restartGame', () => {
        const roomId = socket.data.roomId;
        // ホストチェックを削除し、部屋にいれば誰でもリスタート可能に
        if (roomId && rooms[roomId]) {
            initGame(roomId);
        }
    });

    // 6. 退出・切断
    socket.on('quitGame', () => handleLeave(socket));
    socket.on('disconnect', () => handleLeave(socket));

    function handleLeave(socket) {
        const roomId = socket.data.roomId;
        if (roomId && rooms[roomId]) {
            const room = rooms[roomId];
            
            // プレイヤー削除
            room.players = room.players.filter(p => p.id !== socket.id);
            
            if (room.players.length === 0) {
                // 誰もいなくなったら部屋消滅
                delete rooms[roomId];
            } else {
                // まだ人がいる場合
                if (room.hostId === socket.id) {
                    // ホストが抜けた場合、次の人(配列の先頭)にホストを委譲
                    room.hostId = room.players[0].id;
                }
                
                // ゲーム中に抜けた場合、ターンが進まなくなるのを防ぐ
                if (room.turnIndex >= room.players.length) {
                    room.turnIndex = 0;
                }

                io.to(roomId).emit('gameState', getPublicState(roomId));
                // 「ホストが変わったかも」と通知
                io.to(roomId).emit('hostChanged', room.hostId); 
            }
            io.emit('roomListUpdate', getRoomList());
        }
    }
});

function getRoomList() {
    return Object.values(rooms).map(r => ({
        id: r.id,
        host: r.players[0] ? r.players[0].name : 'Unknown',
        count: r.players.length,
        status: r.status
    }));
}

function getPublicState(roomId) {
    const r = rooms[roomId];
    if (!r) return null;
    return {
        roomId: r.id,
        players: r.players,
        cards: r.cards,
        status: r.status,
        config: r.config,
        turnPlayerId: r.players[r.turnIndex] ? r.players[r.turnIndex].id : null,
        hostId: r.hostId
    };
}

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});