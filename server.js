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

const OBJECTIVE_DEFS = [
  ...COLORS.map(color => ({id:`color_${color}`, kind:"race", title:`${COLOR_NAMES[color]} 탐험 3장`, description:`${COLOR_NAMES[color]} 탐험에 카드 3장을 먼저 놓으세요.`, color})),
  {id:"one_five",kind:"race",title:"한 탐험에 5장",description:"하나의 탐험에 카드 5장을 먼저 놓으세요."},
  {id:"three_expeditions",kind:"race",title:"탐험 3곳 개척",description:"카드가 1장 이상 놓인 탐험 3곳을 먼저 만드세요."},
  {id:"three_consecutive",kind:"race",title:"연속 숫자 3장",description:"하나의 탐험에 이어지는 숫자 3개를 먼저 놓으세요."},
  {id:"most_expeditions",kind:"end",title:"개척한 탐험이 더 많은 사람",description:"게임 종료 시 카드가 1장 이상 놓인 탐험이 더 많은 플레이어가 달성합니다."},
  {id:"best_no_investment",kind:"end",title:"투자 카드 없는 탐험 최고점",description:"투자 카드가 없는 탐험 중 최고 점수가 더 높은 플레이어가 달성합니다."},
  {id:"lowest_hand_sum",kind:"end",title:"손에 든 숫자 합계가 낮은 사람",description:"게임 종료 시 손에 든 숫자 카드의 합이 더 낮은 플레이어가 달성합니다."}
];

function shuffle(items) {
  const a = items.slice();
  for (let i=a.length-1;i>0;i--) { const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; }
  return a;
}
function shuffledDeck() {
  const deck=[];
  for (const color of COLORS) {
    for (let value=2;value<=10;value++) deck.push({id:crypto.randomUUID(),color,value,type:"number"});
    for (let i=0;i<3;i++) deck.push({id:crypto.randomUUID(),color,value:null,type:"investment"});
  }
  return shuffle(deck);
}
function makeRoom(code,hostName,hostToken,socketId,mode) {
  return {
    code, mode:mode==="expansion"?"expansion":"classic",
    objectives:mode==="expansion"?shuffle(OBJECTIVE_DEFS).slice(0,5).map(o=>({...o,claimedBy:null,tied:false})):[],
    players:[{token:hostToken,name:hostName,socketId,hand:[]}],
    deck:shuffledDeck(),discard:Object.fromEntries(COLORS.map(c=>[c,[]])),
    expeditions:[{},{}],current:0,started:false,finished:false,
    lastDiscardColor:null,lastAction:null,createdAt:Date.now(),objectiveResults:[]
  };
}
function playerIndex(room,token){return room.players.findIndex(p=>p.token===token);}
function scoreExpedition(cards){
  if(!cards||!cards.length)return 0;
  const sum=cards.reduce((n,c)=>n+(c.value||0),0);
  const investments=cards.filter(c=>c.type==="investment").length;
  return (sum-20)*(1+investments);
}
function getScores(room){
  return room.expeditions.map(exp=>Object.fromEntries(COLORS.map(c=>[c,scoreExpedition(exp[c]||[])])));
}
function getTotals(room){
  const scores=getScores(room);
  return scores.map((s,i)=>Object.values(s).reduce((a,b)=>a+b,0)+((room.players?.[i]?.objectiveBonus)||0));
}
function countExpeditions(room,idx){
  return COLORS.filter(c=>(room.expeditions[idx][c]||[]).length>0).length;
}
function bestNoInvestmentScore(room,idx){
  const values=COLORS.map(c=>{
    const cards=room.expeditions[idx][c]||[];
    return cards.length && !cards.some(x=>x.type==="investment") ? scoreExpedition(cards) : null;
  }).filter(v=>v!==null);
  return values.length?Math.max(...values):0;
}
function handNumberSum(room,idx){
  return room.players[idx].hand.reduce((sum,c)=>sum+(c.type==="number"?(c.value||0):0),0);
}
function hasThreeConsecutive(cards){
  const values=[...new Set(cards.filter(c=>c.type==="number").map(c=>c.value))].sort((a,b)=>a-b);
  return values.some((v,i)=>values.includes(v+1)&&values.includes(v+2));
}
function objectiveSatisfied(room,idx,obj){
  if(obj.id.startsWith("color_")) return (room.expeditions[idx][obj.color]||[]).length>=3;
  if(obj.id==="one_five") return COLORS.some(c=>(room.expeditions[idx][c]||[]).length>=5);
  if(obj.id==="three_expeditions") return countExpeditions(room,idx)>=3;
  if(obj.id==="three_consecutive") return COLORS.some(c=>hasThreeConsecutive(room.expeditions[idx][c]||[]));
  return false;
}
function awardObjective(room,obj,idx){
  if(obj.claimedBy!==null)return;
  obj.claimedBy=idx;
  room.players[idx].objectiveBonus=(room.players[idx].objectiveBonus||0)+10;
  room.lastAction=`${room.players[idx].name}님이 확장 목표 '${obj.title}'을(를) 먼저 달성했습니다! +10점`;
}
function checkRaceObjectives(room,idx){
  if(room.mode!=="expansion")return;
  for(const obj of room.objectives){
    if(obj.kind==="race"&&obj.claimedBy===null&&objectiveSatisfied(room,idx,obj)) awardObjective(room,obj,idx);
  }
}
function publicObjectiveState(room){
  return room.objectives.map(o=>({...o,claimedBy:o.claimedBy===null?null:room.players[o.claimedBy]?.name||"플레이어"}));
}
function publicPlayer(p,idx){
  return {name:p.name,cardCount:p.hand.length,isOnline:!!p.socketId,isYou:false};
}
function stateFor(room,idx){
  const scores=getScores(room);
  const totals=getTotals(room);
  return {
    code:room.code,mode:room.mode,objectives:publicObjectiveState(room),
    players:room.players.map((p,i)=>({...publicPlayer(p,i),isYou:i===idx})),
    hand:room.players[idx].hand,discard:room.discard,expeditions:room.expeditions,
    current:room.current,you:idx,drawCount:room.deck.length,
    started:room.started,finished:room.finished,scores,totals,
    objectiveBonuses:room.players.map(p=>p.objectiveBonus||0),
    objectiveResults:room.objectiveResults,
    lastAction:room.lastAction,isYourTurn:room.started&&!room.finished&&room.current===idx
  };
}
function broadcast(room){
  room.players.forEach((p,i)=>{if(p.socketId)io.to(p.socketId).emit("state",stateFor(room,i));});
}
function errorTo(socket,msg){socket.emit("gameError",msg);}
function getRoom(socket){
  const {roomCode,token}=socket.data||{};
  const room=rooms.get(roomCode);
  if(!room)return null;
  const idx=playerIndex(room,token);
  return idx<0?null:{room,idx,player:room.players[idx]};
}
function evaluateEndObjectives(room){
  if(room.mode!=="expansion")return;
  const outcomes={
    most_expeditions:[countExpeditions(room,0),countExpeditions(room,1)],
    best_no_investment:[bestNoInvestmentScore(room,0),bestNoInvestmentScore(room,1)],
    lowest_hand_sum:[handNumberSum(room,0),handNumberSum(room,1)]
  };
  for(const obj of room.objectives){
    if(obj.kind!=="end")continue;
    const vals=outcomes[obj.id];
    if(!vals)continue;
    let winner=null;
    if(obj.id==="lowest_hand_sum") winner=vals[0]===vals[1]?null:(vals[0]<vals[1]?0:1);
    else winner=vals[0]===vals[1]?null:(vals[0]>vals[1]?0:1);
    if(winner===null){obj.tied=true;room.objectiveResults.push({id:obj.id,title:obj.title,winner:null,values:vals});}
    else {obj.claimedBy=winner;room.players[winner].objectiveBonus=(room.players[winner].objectiveBonus||0)+10;room.objectiveResults.push({id:obj.id,title:obj.title,winner:room.players[winner].name,values:vals});}
  }
}
function begin(room){
  if(room.players.length!==2)return;
  for(const p of room.players){p.hand=room.deck.splice(0,8);p.objectiveBonus=0;}
  room.started=true;room.current=0;
  room.lastAction=room.mode==="expansion"?"확장판 게임 시작! 공개된 목표 5장을 확인하세요.":"게임 시작! 먼저 노랑색부터 탐험을 시작해 보세요.";
}
function finishIfNeeded(room){
  if(room.deck.length===0&&!room.finished){
    room.finished=true;
    evaluateEndObjectives(room);
    room.lastAction="카드 더미가 소진되어 게임이 종료되었습니다.";
  }
}
io.on("connection",socket=>{
  socket.on("createRoom",({name,token,mode})=>{
    name=String(name||"플레이어 1").trim().slice(0,16)||"플레이어 1";
    token=token||crypto.randomUUID();
    let code;do{code=String(Math.floor(100000+Math.random()*900000));}while(rooms.has(code));
    const room=makeRoom(code,name,token,socket.id,mode);
    rooms.set(code,room);socket.data={roomCode:code,token};
    socket.emit("joined",{code,token,idx:0});broadcast(room);
  });
  socket.on("joinRoom",({code,name,token})=>{
    code=String(code||"").trim();const room=rooms.get(code);
    if(!room)return errorTo(socket,"방 코드를 찾을 수 없습니다.");
    name=String(name||"플레이어 2").trim().slice(0,16)||"플레이어 2";token=token||crypto.randomUUID();
    let idx=playerIndex(room,token);
    if(idx===-1){
      if(room.players.length>=2)return errorTo(socket,"이미 두 명이 참여한 방입니다.");
      if(room.started)return errorTo(socket,"이미 시작된 게임입니다.");
      room.players.push({token,name,socketId:socket.id,hand:[],objectiveBonus:0});idx=1;
    }else room.players[idx].socketId=socket.id;
    socket.data={roomCode:code,token};socket.emit("joined",{code,token,idx});
    if(room.players.length===2&&!room.started)begin(room);
    broadcast(room);
  });
  socket.on("reconnectRoom",({code,token})=>{
    const room=rooms.get(String(code||""));
    if(!room)return errorTo(socket,"게임 방이 서버에 남아 있지 않습니다. 새 방을 만들어 주세요.");
    const idx=playerIndex(room,token);
    if(idx<0)return errorTo(socket,"이 기기에서 참여한 게임이 아닙니다.");
    room.players[idx].socketId=socket.id;socket.data={roomCode:room.code,token};
    socket.emit("joined",{code:room.code,token,idx});broadcast(room);
  });
  socket.on("playCard",({cardId,expedition})=>{
    const ctx=getRoom(socket);if(!ctx)return;
    const {room,idx,player}=ctx;
    if(!room.started||room.finished||room.current!==idx)return errorTo(socket,"지금은 내 차례가 아닙니다.");
    const pos=player.hand.findIndex(c=>c.id===cardId);if(pos<0)return errorTo(socket,"카드를 찾을 수 없습니다.");
    const card=player.hand[pos];
    if(!COLORS.includes(expedition)||card.color!==expedition)return errorTo(socket,"카드 색상과 탐험 지역이 다릅니다.");
    const pile=room.expeditions[idx][expedition]||[];
    const nums=pile.filter(c=>c.type==="number");
    if(card.type==="number"&&nums.length&&card.value<=nums[nums.length-1].value)return errorTo(socket,"숫자 카드는 이전 숫자보다 큰 카드만 낼 수 있습니다.");
    if(card.type==="investment"&&nums.length)return errorTo(socket,"투자 카드는 숫자 카드보다 먼저 내야 합니다.");
    player.hand.splice(pos,1);
    if(!room.expeditions[idx][expedition])room.expeditions[idx][expedition]=[];
    room.expeditions[idx][expedition].push(card);
    room.lastDiscardColor=null;
    room.lastAction=`${player.name}님이 ${COLOR_NAMES[expedition]} 탐험에 카드를 냈습니다.`;
    checkRaceObjectives(room,idx);
    socket.emit("mustDraw");broadcast(room);
  });
  socket.on("discardCard",({cardId})=>{
    const ctx=getRoom(socket);if(!ctx)return;
    const {room,idx,player}=ctx;
    if(!room.started||room.finished||room.current!==idx)return errorTo(socket,"지금은 내 차례가 아닙니다.");
    const pos=player.hand.findIndex(c=>c.id===cardId);if(pos<0)return errorTo(socket,"카드를 찾을 수 없습니다.");
    const card=player.hand.splice(pos,1)[0];room.discard[card.color].push(card);room.lastDiscardColor=card.color;
    room.lastAction=`${player.name}님이 ${COLOR_NAMES[card.color]} 카드를 버렸습니다.`;
    socket.emit("mustDraw");broadcast(room);
  });
  socket.on("drawCard",({source,color})=>{
    const ctx=getRoom(socket);if(!ctx)return;
    const {room,idx,player}=ctx;
    if(!room.started||room.finished||room.current!==idx)return errorTo(socket,"지금은 내 차례가 아닙니다.");
    if(player.hand.length!==7)return errorTo(socket,"먼저 카드 한 장을 내거나 버려야 합니다.");
    let card;
    if(source==="deck"){if(!room.deck.length)return errorTo(socket,"카드 더미가 비어 있습니다.");card=room.deck.pop();}
    else if(source==="discard"){
      if(!COLORS.includes(color))return errorTo(socket,"버린 카드 색상을 선택해 주세요.");
      if(color===room.lastDiscardColor)return errorTo(socket,"이번 차례에 버린 색상의 버림 더미에서는 가져올 수 없습니다.");
      if(!room.discard[color].length)return errorTo(socket,"해당 버림 더미에 카드가 없습니다.");
      card=room.discard[color].pop();
    }else return errorTo(socket,"카드를 가져올 위치를 선택해 주세요.");
    player.hand.push(card);room.lastDiscardColor=null;room.current=1-idx;
    room.lastAction=`${player.name}님이 카드를 가져갔습니다.`;
    finishIfNeeded(room);broadcast(room);
  });
  socket.on("disconnect",()=>{
    const ctx=getRoom(socket);
    if(ctx){ctx.player.socketId=null;broadcast(ctx.room);}
  });
});
const PORT=process.env.PORT||3000;
server.listen(PORT,"0.0.0.0",()=>console.log(`Lost Cities running on ${PORT}`));
