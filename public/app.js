const socket=io();
const $=id=>document.getElementById(id);
const COLORS=["yellow","blue","white","green","red"];
const NAMES={yellow:"노랑",blue:"파랑",white:"흰색",green:"초록",red:"빨강"};
let myToken=localStorage.getItem("lc_token"),roomCode=localStorage.getItem("lc_room"),game=null,selected=null,pendingDraw=false;
function showGame(){$("lobby").hidden=true;$("game").hidden=false;}
function showLobby(){$("lobby").hidden=false;$("game").hidden=true;}
function connectStatus(t){$("connection").textContent=t;}
socket.on("connect",()=>{connectStatus("서버 연결됨");if(myToken&&roomCode)socket.emit("reconnectRoom",{code:roomCode,token:myToken});});
socket.on("disconnect",()=>connectStatus("연결 끊김 · 재접속 중"));
socket.on("joined",d=>{roomCode=d.code;myToken=d.token;localStorage.setItem("lc_room",roomCode);localStorage.setItem("lc_token",myToken);showGame();$("codeLabel").textContent=roomCode;});
socket.on("gameError",m=>{$("lobbyError").textContent=m;$("hint").textContent=m;});
socket.on("mustDraw",()=>{pendingDraw=true;render();});
socket.on("state",s=>{game=s;pendingDraw=!!(s.isYourTurn&&s.hand.length===7);showGame();render();});
$("create").onclick=()=>{const name=$("name").value.trim()||"플레이어 1";const mode=document.querySelector('input[name="gameMode"]:checked')?.value||"classic";localStorage.removeItem("lc_room");socket.emit("createRoom",{name,token:crypto.randomUUID(),mode});$("lobbyError").textContent="";};
$("join").onclick=()=>{const code=$("roomCode").value.trim();if(code.length!==6){$("lobbyError").textContent="6자리 초대 코드를 입력해 주세요.";return;}localStorage.removeItem("lc_room");socket.emit("joinRoom",{code,name:$("name").value.trim()||"플레이어 2",token:myToken||crypto.randomUUID()});};
$("copy").onclick=async()=>{try{await navigator.clipboard.writeText(roomCode);$("copy").textContent="복사 완료";setTimeout(()=>$("copy").textContent="코드 복사",1500);}catch(e){alert("초대 코드: "+roomCode);}};
$("leave").onclick=()=>{localStorage.removeItem("lc_room");localStorage.removeItem("lc_token");myToken=null;roomCode=null;game=null;showLobby();};
function makeCard(c,small=false){const d=document.createElement("div");d.className=(small?"mini ":"card ")+c.color;d.innerHTML=c.type==="investment"?(small?"×":"<span class='sym'>×</span><span class='label'>투자</span>"):(small?c.value:`<span class="label">${NAMES[c.color]}</span><span class="num">${c.value}</span><span class="label">탐험</span>`);return d;}
function render(){
 if(!game)return;
 $("codeLabel").textContent=game.code;$("remainingCount").textContent=game.drawCount??0;
 const opponent=game.players.find(p=>!p.isYou);
 $("opponentName").textContent=opponent?opponent.name:"상대방";
 $("opponentOnline").textContent=opponent?(opponent.isOnline?"● 접속 중":"○ 연결 끊김"):"접속 대기";
 $("opponentCards").innerHTML=opponent?Array.from({length:opponent.cardCount},()=>"<i></i>").join(""):"";
 $("actionLabel").textContent=game.lastAction||(!game.started?"상대방의 접속을 기다리는 중":game.finished?"게임 종료":game.isYourTurn?"내 차례입니다. 카드를 내고 한 장을 가져오세요.":"상대방의 차례입니다. 잠시 기다려 주세요.");
 $("handCount").textContent=`${game.hand.length}장`;
 const board=$("board");board.innerHTML="";
 [1-game.you,game.you].forEach(playerIdx=>{
  const isMine=playerIdx===game.you,isActive=game.started&&!game.finished&&(isMine?game.isYourTurn:!game.isYourTurn);
  const row=document.createElement("section");row.className="player-board"+(isMine?" mine":" opponent-board")+(isActive?" active-turn":"");
  const title=document.createElement("div");title.className="player-board-title";
  const player=game.players[playerIdx],playerName=isMine?"내 탐험":(player?.name||"상대방")+" 탐험";
  title.innerHTML=`<b>${playerName}</b><span class="turn-badge">${isActive?(isMine?"● 내 차례":"● 상대 차례"):""}</span><span class="board-total">${game.totals[playerIdx]}점</span>`;
  const tracks=document.createElement("div");tracks.className="tracks-grid";
  COLORS.forEach(color=>{const t=document.createElement("div");t.className="track";const cards=game.expeditions[playerIdx][color]||[];const head=document.createElement("div");head.className="trackhead";head.textContent=NAMES[color];const col=document.createElement("div");col.className="trackcol";if(!cards.length)col.innerHTML='<div class="empty">미개척</div>';cards.forEach(c=>col.appendChild(makeCard(c,true)));const score=document.createElement("div");score.className="score";score.textContent=`${game.scores[playerIdx][color]}점`;t.append(head,col,score);tracks.appendChild(t);});
  row.append(title,tracks);board.appendChild(row);
 });
 renderDiscardBoard();
 const hand=$("hand");hand.innerHTML="";
 game.hand.slice().sort((a,b)=>COLORS.indexOf(a.color)-COLORS.indexOf(b.color)||(a.type===b.type?((a.value||0)-(b.value||0)):a.type==="investment"?-1:1)).forEach(c=>{const el=makeCard(c);if(selected===c.id)el.classList.add("selected");el.onclick=()=>{if(!game.isYourTurn||pendingDraw||game.finished)return;selected=c.id;openCardAction(c);};hand.appendChild(el);});
 $("drawPanel").hidden=!pendingDraw||game.finished;
 $("hint").textContent=game.finished?"게임이 종료되었습니다.":pendingDraw?"카드를 낸 뒤 덱 또는 버림 더미에서 한 장을 가져오세요.":game.isYourTurn?"카드를 눌러 탐험에 사용하거나 버리세요.":"상대방의 차례를 기다려 주세요.";
 $("result").hidden=!game.finished;if(game.finished)renderResult();
 renderObjectives();
}
function openCardAction(card){
 const modal=$("modal"),actions=$("modalActions");actions.innerHTML="";
 $("modalTitle").textContent=`${NAMES[card.color]} ${card.type==="investment"?"투자 카드":card.value+" 카드"}`;$("modalText").textContent="이 카드를 어떻게 사용할까요?";
 const play=document.createElement("button");play.className="primary";play.textContent="탐험에 사용하기";play.onclick=()=>{modal.hidden=true;socket.emit("playCard",{cardId:card.id,expedition:card.color});selected=null;};actions.appendChild(play);
 const discard=document.createElement("button");discard.className="secondary";discard.textContent="버리기";discard.onclick=()=>{modal.hidden=true;socket.emit("discardCard",{cardId:card.id});selected=null;};actions.appendChild(discard);
 $("modalCancel").onclick=()=>{modal.hidden=true;selected=null;render();};modal.hidden=false;
}
$("drawDeck").onclick=()=>socket.emit("drawCard",{source:"deck"});
function renderDiscardBoard(){
 const wrap=$("discardBoard");if(!wrap)return;wrap.innerHTML="";
 COLORS.forEach(color=>{const pile=game.discard[color]||[],top=pile.length?pile[pile.length-1]:null;const item=document.createElement("div");item.className="discard-pile";const label=document.createElement("div");label.className="discard-label";label.textContent=NAMES[color];const topBox=document.createElement("div");topBox.className="discard-top"+(top?" has-card":"");if(top){topBox.classList.add(top.color);topBox.innerHTML=top.type==="investment"?'<span class="discard-symbol">×</span><small>투자</small>':`<strong>${top.value}</strong>`;}else topBox.innerHTML='<span class="discard-empty">비어 있음</span>';const count=document.createElement("div");count.className="discard-count";count.textContent=`${pile.length}장`;item.append(label,topBox,count);const canTake=pendingDraw&&top&&color!==game.lastDiscardColor&&!game.finished;if(canTake){item.classList.add("can-take");item.title="눌러서 가져오기";item.onclick=()=>socket.emit("drawCard",{source:"discard",color});}else if(pendingDraw&&top&&color===game.lastDiscardColor)item.classList.add("blocked");wrap.appendChild(item);});
}
function renderObjectives(){
 const panel=$("objectivesPanel");if(!panel)return;
 const active=game.mode==="expansion";panel.hidden=!active;if(!active)return;
 const objectives=game.objectives||[],claimed=objectives.filter(o=>o.claimedBy!==null).length;
 $("objectiveCount").textContent=`${claimed}/${objectives.length} 달성`;
 const list=$("objectivesList");list.innerHTML="";
 objectives.forEach(obj=>{
  const item=document.createElement("div");item.className="objective-item"+(obj.claimedBy!==null?" achieved":"");
  const badge=document.createElement("span");badge.className="objective-badge";badge.textContent=obj.kind==="race"?"선착순":"+10";
  const body=document.createElement("div");body.className="objective-body";
  const title=document.createElement("b");title.textContent=obj.title;
  const desc=document.createElement("small");desc.textContent=obj.description;
  const status=document.createElement("span");status.className="objective-status";
  status.textContent=obj.claimedBy!==null?`${obj.claimedBy} 달성 · +10점`:obj.tied?"동점 · 보상 없음":obj.kind==="end"?"게임 종료 후 판정":"진행 중";
  body.append(title,desc,status);item.append(badge,body);list.appendChild(item);
 });
 const end=$("objectiveEndResults");end.hidden=!(game.finished&&game.objectiveResults?.length);
 if(!end.hidden){end.innerHTML="<b>게임 종료 목표 판정</b>";game.objectiveResults.forEach(r=>{const p=document.createElement("p");p.textContent=`${r.title}: ${r.winner||"동점 (보상 없음)"}`;end.appendChild(p);});}
}
function renderResult(){
 const r=$("result");r.innerHTML="<div class='win'>게임 종료!</div>";
 game.players.forEach((p,i)=>{const row=document.createElement("div");row.className="resultrow";const bonus=game.objectiveBonuses?.[i]||0;row.innerHTML=`<span>${p.name}${i===game.you?" (나)":""} <small>목표 보너스 +${bonus}</small></span><b>${game.totals[i]}점</b>`;r.appendChild(row);});
 const msg=document.createElement("p");msg.textContent=game.totals[game.you]===game.totals[1-game.you]?"무승부입니다!":game.totals[game.you]>game.totals[1-game.you]?"축하합니다! 내가 이겼어요.":"아쉽지만 상대방이 이겼어요.";r.appendChild(msg);
}
if("serviceWorker"in navigator)window.addEventListener("load",()=>navigator.serviceWorker.register("/sw.js").catch(()=>{}));
