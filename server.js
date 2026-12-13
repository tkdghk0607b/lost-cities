const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
app.use(express.static("public"));

const rooms = new Map();
const COLORS = ["yellow", "blue", "white", "green", "red"];
const COLOR_NAMES = {yellow:"노랑", blue:"파랑", white:"흰색", green:"초록", red:"빨강"};

function shuffledDeck() {
  const deck = [];
  for (const color of COLORS) {
    for (let value = 2; value <= 10; value++) deck.push({id:crypto.randomUUID(), color, value, type:"number"});
    for (let i = 0; i < 3; i++) deck.push({id:crypto.randomUUID(), color, value:null, type:"investment"});
  }
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}
function makeRoom(code, hostName, hostToken, socketId) {
  return {
    code, players:[{token:hostToken, name:hostName, socketId, hand:[]}],
    deck:shuffledDeck(), discard:Object.fromEntries(COLORS.map(c=>[c,[]])),
    expeditions:[{},{}], current:0, started:false, finished:false,
    lastDiscardColor:null, lastAction:null, createdAt:Date.now()
  };
}
function playerIndex(room, token) { return room.players.findIndex(p=>p.token===token); }
function scoreExpedition(cards) {
  if (!cards || !cards.length) return 0;
  const sum = cards.reduce((n,c)=>n+(c.value||0),0);
  const investments = cards.filter(c=>c.type==="investment").length;
  return (sum - 20) * (1 + investments);
}
function publicPlayer(p, idx, room) {
  return {name:p.name, cardCount:p.hand.length, isOnline:!!p.socketId, isYou:false};
}
function stateFor(room, idx) {
  const me = room.players[idx];
  const other = room.players[1-idx];
  const scores = room.expeditions.map(exp=>Object.fromEntries(COLORS.map(c=>[c,scoreExpedition(exp[c]||[])])));
  const totals = scores.map(s=>Object.values(s).reduce((a,b)=>a+b,0));
  return {
    code:room.code, players:room.players.map((p,i)=>({...publicPlayer(p,i,room),isYou:i===idx})),
    hand:me.hand, discard:room.discard, expeditions:room.expeditions,
    current:room.current, you:idx, drawCount:room.deck.length,
    started:room.started, finished:room.finished, scores, totals,
    lastAction:room.lastAction, isYourTurn:room.started&&!room.finished&&room.current===idx
  };
}
function broadcast(room) {
  room.players.forEach((p,i)=>{ if(p.socketId) io.to(p.socketId).emit("state", stateFor(room,i)); });
}
function errorTo(socket, msg) { socket.emit("gameError", msg); }
function getRoom(socket) {
  const {roomCode, token} = socket.data;
  const room = rooms.get(roomCode);
  if (!room) return null;
  const idx = playerIndex(room, token);
  return idx < 0 ? null : {room, idx, player:room.players[idx]};
}
function begin(room) {
  if (room.players.length !== 2) return;
  for (const p of room.players) p.hand = room.deck.splice(0,8);
  room.started = true;
  room.current = 0;
  room.lastAction = "게임 시작! 먼저 노랑색부터 탐험을 시작해 보세요.";
}
function finishIfNeeded(room) {
  if (room.deck.length === 0) {
    room.finished = true;
    room.lastAction = "카드 더미가 소진되어 게임이 종료되었습니다.";
  }
}
io.on("connection", socket => {
  socket.on("createRoom", ({name, token}) => {
    name = String(name||"플레이어 1").trim().slice(0,16) || "플레이어 1";
    token = token || crypto.randomUUID();
    let code;
    do { code = String(Math.floor(100000 + Math.random()*900000)); } while(rooms.has(code));
    const room = makeRoom(code,name,token,socket.id);
    rooms.set(code,room);
    socket.data = {roomCode:code,token};
    socket.emit("joined", {code,token,idx:0});
    broadcast(room);
  });
  socket.on("joinRoom", ({code,name,token}) => {
    code = String(code||"").trim();
    const room = rooms.get(code);
    if (!room) return errorTo(socket,"방 코드를 찾을 수 없습니다.");
    name = String(name||"플레이어 2").trim().slice(0,16) || "플레이어 2";
    token = token || crypto.randomUUID();
    let idx = playerIndex(room,token);
    if (idx === -1) {
      if (room.players.length >= 2) return errorTo(socket,"이미 두 명이 참여한 방입니다.");
      if (room.started) return errorTo(socket,"이미 시작된 게임입니다.");
      room.players.push({token,name,socketId:socket.id,hand:[]});
      idx = 1;
    } else {
      room.players[idx].socketId = socket.id;
    }
    socket.data = {roomCode:code,token};
    socket.emit("joined",{code,token,idx});
    if (room.players.length===2 && !room.started) begin(room);
    broadcast(room);
  });
  socket.on("reconnectRoom", ({code,token}) => {
    const room = rooms.get(String(code||""));
    if (!room) return errorTo(socket,"게임 방이 서버에 남아 있지 않습니다. 새 방을 만들어 주세요.");
    const idx = playerIndex(room,token);
    if (idx < 0) return errorTo(socket,"이 기기에서 참여한 게임이 아닙니다.");
    room.players[idx].socketId = socket.id;
    socket.data = {roomCode:room.code,token};
    socket.emit("joined",{code:room.code,token,idx});
    broadcast(room);
  });
  socket.on("playCard", ({cardId, expedition}) => {
    const ctx=getRoom(socket); if(!ctx) return;
    const {room,idx,player}=ctx;
    if(!room.started||room.finished||room.current!==idx) return errorTo(socket,"지금은 내 차례가 아닙니다.");
    const pos=player.hand.findIndex(c=>c.id===cardId);
    if(pos<0) return errorTo(socket,"카드를 찾을 수 없습니다.");
    const card=player.hand[pos];
    if(!COLORS.includes(expedition)||card.color!==expedition) return errorTo(socket,"카드 색상과 탐험 지역이 다릅니다.");
    const pile=room.expeditions[idx][expedition] || [];
    const nums=pile.filter(c=>c.type==="number");
    if(card.type==="number" && nums.length && card.value<=nums[nums.length-1].value)
      return errorTo(socket,"숫자 카드는 이전 숫자보다 큰 카드만 낼 수 있습니다.");
    if(card.type==="investment" && nums.length)
      return errorTo(socket,"투자 카드는 숫자 카드보다 먼저 내야 합니다.");
    player.hand.splice(pos,1);
    if(!room.expeditions[idx][expedition]) room.expeditions[idx][expedition]=[];
    room.expeditions[idx][expedition].push(card);
    room.lastDiscardColor=null;
    room.lastAction=`${player.name}님이 ${COLOR_NAMES[expedition]} 탐험에 카드를 냈습니다.`;
    socket.emit("mustDraw");
    broadcast(room);
  });
  socket.on("discardCard", ({cardId}) => {
    const ctx=getRoom(socket); if(!ctx) return;
    const {room,idx,player}=ctx;
    if(!room.started||room.finished||room.current!==idx) return errorTo(socket,"지금은 내 차례가 아닙니다.");
    const pos=player.hand.findIndex(c=>c.id===cardId);
    if(pos<0) return errorTo(socket,"카드를 찾을 수 없습니다.");
    const card=player.hand.splice(pos,1)[0];
    room.discard[card.color].push(card);
    room.lastDiscardColor=card.color;
    room.lastAction=`${player.name}님이 ${COLOR_NAMES[card.color]} 카드를 버렸습니다.`;
    socket.emit("mustDraw");
    broadcast(room);
  });
  socket.on("drawCard", ({source,color}) => {
    const ctx=getRoom(socket); if(!ctx) return;
    const {room,idx,player}=ctx;
    if(!room.started||room.finished||room.current!==idx) return errorTo(socket,"지금은 내 차례가 아닙니다.");
    if(player.hand.length!==7) return errorTo(socket,"먼저 카드 한 장을 내거나 버려야 합니다.");
    let card;
    if(source==="deck") {
      if(!room.deck.length) return errorTo(socket,"카드 더미가 비어 있습니다.");
      card=room.deck.pop();
    } else if(source==="discard") {
      if(!COLORS.includes(color)) return errorTo(socket,"버린 카드 색상을 선택해 주세요.");
      if(color===room.lastDiscardColor) return errorTo(socket,"이번 차례에 버린 색상의 버림 더미에서는 가져올 수 없습니다.");
      if(!room.discard[color].length) return errorTo(socket,"해당 버림 더미에 카드가 없습니다.");
      card=room.discard[color].pop();
    } else return errorTo(socket,"카드를 가져올 위치를 선택해 주세요.");
    player.hand.push(card);
    room.lastDiscardColor=null;
    room.current=1-idx;
    room.lastAction=`${player.name}님이 카드를 가져갔습니다.`;
    finishIfNeeded(room);
    broadcast(room);
  });
  socket.on("disconnect",()=>{
    const ctx=getRoom(socket);
    if(ctx){ctx.player.socketId=null;broadcast(ctx.room);}
  });
});

const PORT=process.env.PORT||3000;
server.listen(PORT,"0.0.0.0",()=>console.log(`Lost Cities running on ${PORT}`));