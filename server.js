const express = require('express');
const app = express();
const http = require('http').createServer(app);
const io = require('socket.io')(http);
const path = require('path');
const fs = require('fs');

app.use(express.static(path.join(__dirname, 'public')));

let players = [];
let gameInProgress = false;
let votes = {}; // Stocke les votes : { "id_voteur": "id_cible" }

// --- CHARGEMENT DES MOTS ---
function loadWords() {
    try {
        const data = fs.readFileSync('mots.txt', 'utf8');
        const lines = data.split('\n');
        const pairs = [];
        lines.forEach(line => {
            const parts = line.trim().split(';');
            if (parts.length === 2) {
                pairs.push({ civil: parts[0].trim(), undercover: parts[1].trim() });
            }
        });
        return pairs;
    } catch (err) {
        console.error("Erreur lecture mots.txt", err);
        return [];
    }
}

// --- LOGIQUE SOCKET ---
io.on('connection', (socket) => {
    console.log('Joueur connecté:', socket.id);

    // Connexion
    socket.on('joinGame', (username) => {
        if (gameInProgress) {
            socket.emit('errorMsg', "Partie en cours !");
            return;
        }
        const player = { id: socket.id, name: username, role: '', word: '' };
        players.push(player);
        io.emit('updatePlayerList', players);
    });

    // Début de partie
    socket.on('startGame', () => {
        if (players.length < 3) return io.emit('errorMsg', "3 joueurs minimum !");
        
        const wordPairs = loadWords();
        if (wordPairs.length === 0) return io.emit('errorMsg', "Erreur mots.txt !");

        gameInProgress = true;
        votes = {}; // Reset des votes
        
        const pair = wordPairs[Math.floor(Math.random() * wordPairs.length)];
        let nbUndercover = players.length >= 6 ? 2 : 1;
        let nbCivil = players.length - nbUndercover;

        let roles = Array(nbCivil).fill('civil').concat(Array(nbUndercover).fill('undercover'));
        roles = roles.sort(() => Math.random() - 0.5);

        players.forEach((player, index) => {
            player.role = roles[index];
            player.word = (player.role === 'civil') ? pair.civil : pair.undercover;
            io.to(player.id).emit('gameStarted', { word: player.word, role: player.role });
        });

        io.emit('gameStatus', "DÉBATTEZ ! Qui est l'intrus ?");
    });

    // Lancer la phase de vote
    socket.on('startVotePhase', () => {
        io.emit('showVoteScreen', players);
        io.emit('gameStatus', "VOTE EN COURS... Choisissez un suspect !");
    });

    // Recevoir un vote
    socket.on('submitVote', (targetId) => {
        // Enregistre le vote
        votes[socket.id] = targetId;

        // Vérifie si tout le monde a voté
        if (Object.keys(votes).length === players.length) {
            calculateResults();
        } else {
            // Dit aux autres qu'un joueur a voté (sans dire qui)
            const voterName = players.find(p => p.id === socket.id).name;
            io.emit('gameStatus', `${voterName} a voté... (${Object.keys(votes).length}/${players.length})`);
        }
    });

    // Calcul des résultats
    function calculateResults() {
        // Compter les voix
        let counts = {};
        for (let voterId in votes) {
            let targetId = votes[voterId];
            counts[targetId] = (counts[targetId] || 0) + 1;
        }

        // Trouver la personne éliminée (celle qui a le plus de voix)
        let eliminatedId = Object.keys(counts).reduce((a, b) => counts[a] > counts[b] ? a : b);
        let eliminatedPlayer = players.find(p => p.id === eliminatedId);

        if (!eliminatedPlayer) return; // Sécurité

        // Vérifier qui a gagné
        let winner = "";
        let message = "";

        if (eliminatedPlayer.role === 'undercover') {
            winner = "CIVILS";
            message = `Bravo ! ${eliminatedPlayer.name} était bien l'Undercover !`;
        } else {
            winner = "UNDERCOVER";
            message = `Perdu ! ${eliminatedPlayer.name} était innocent (Civil). L'Undercover a gagné.`;
        }

        // Révéler les rôles
        let revealList = players.map(p => `${p.name} était ${p.role} (${p.word})`).join('<br>');

        io.emit('gameOver', {
            winner: winner,
            message: message,
            details: revealList
        });
        
        gameInProgress = false;
    }

    // Reset
    socket.on('resetGame', () => {
        gameInProgress = false;
        votes = {};
        players.forEach(p => { p.role = ''; p.word = ''; });
        io.emit('resetView');
    });

    // Déconnexion
    socket.on('disconnect', () => {
        players = players.filter(p => p.id !== socket.id);
        delete votes[socket.id]; // Supprime son vote s'il part
        io.emit('updatePlayerList', players);
        if (players.length === 0) gameInProgress = false;
    });
});

const PORT = process.env.PORT || 3000;
http.listen(PORT, () => {
    console.log(`Serveur prêt sur le port ${PORT}`);
});