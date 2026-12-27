"use strict";
const canvas = document.getElementById("game"), ctx = canvas.getContext("2d");
const primary = document.getElementById("primary"), board = document.getElementById("board");
const menu = document.getElementById("menu"), pilot = document.getElementById("pilot");
const pilotLabel = document.getElementById("pilotLabel");
const difficultySelect = document.getElementById("difficulty"), difficultyLabel = document.getElementById("difficultyLabel");
// speed: obstacle speed, delay: time between obstacles, score: score multiplier
const DIFFICULTIES = {
  easy:   {label:"Easy",   speed:0.8, delay:1.3, score:0.8},
  normal: {label:"Normal", speed:1,   delay:1,   score:1},
  hard:   {label:"Hard",   speed:1.2, delay:0.8, score:1.5}
};
let difficulty = "normal";
// Backend: null means "no answer from the server", so the local data is used
let sessionRequest = Promise.resolve(null), serverRecords = null, loadCount = 0;
let routes = null; // one airport route per level, read from the database
async function api(path, body) {
  const options = body ? {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)} : {};
  options.signal = AbortSignal.timeout(3000);
  const response = await fetch(path, options);
  if (!response.ok) throw new Error("Server answered " + response.status);
  return response.json();
}
async function startSession(mode) {
  try {
    const data = await api("/api/game/start", {difficulty:mode});
    return typeof data.sessionId === "string" ? data.sessionId : null;
  } catch (_) { return null; }
}
async function sendResult(game) {
  const session = sessionRequest;
  let message;
  try {
    const sessionId = await session;
    if (!sessionId) throw new Error("No session");
    const data = await api("/api/game/finish", {...game, sessionId});
    if (!Number.isFinite(data.finalScore)) throw new Error("Unexpected answer");
    message = "Server saved " + data.finalScore + " pts (" + DIFFICULTIES[game.difficulty].label + ")";
  } catch (_) { message = "Server unavailable: score saved in this browser only"; }
  if (session !== sessionRequest) return; // a new game has started meanwhile
  result = message;
  if (state === "board") loadLeaderboard();
}
async function loadLeaderboard() {
  const count = ++loadCount;
  serverRecords = null;
  try {
    const data = await api("/api/leaderboard");
    const valid = Array.isArray(data.entries) && data.entries.every(r => r && typeof r.name === "string" && Number.isFinite(r.score));
    if (valid && count === loadCount) serverRecords = data.entries;
  } catch (_) {}
}
async function loadRoutes() {
  try {
    const data = await api("/api/routes");
    if (Array.isArray(data.routes) && data.routes.length===3 && data.routes.every(r => r.from && r.to && Number.isFinite(r.distanceKm))) routes = data.routes;
  } catch (_) {} // no database: the game is played without route information
}
loadRoutes();
function tripText() {
  const legs = routes.slice(0,level), km = legs.reduce((sum,r)=>sum+r.distanceKm,0), co2 = legs.reduce((sum,r)=>sum+r.co2Kg,0);
  return legs[0].from.ident+" to "+legs[legs.length-1].to.ident+": "+km+" km, est. "+co2.toFixed(1)+" kg CO2 per passenger";
}
const images = {};

for (const name of [
  "Plane", "Coin", "Sun", "obs1",
  "rock", "whitecloud", "blackcloud", "lightning"
]) {
  const img = new Image();
  img.src = "assets/" + name.toLowerCase() + ".png";
  images[name] = img;
}
const keys = new Set(), W = 1000, H = 600;
const rand = (a,b) => a + Math.random() * (b-a);
const clamp = (v,a,b) => Math.max(a,Math.min(b,v));
let state = "menu", level = 1, hp = 100, coins = 0, x = 100, y = 200;
let obstacles = [], pickups = [], bullets = [], effects = [], timer = 30, spawn = 0, spawnDelay = 0;
let coinTimer = 0, coinDelay = 0, flash = 0, noCoinFlash = 0, nameFlash = 0, pilotName = "", needNameReset = false, result = "", returnState = "menu";
let records = [];
try {
  const saved = JSON.parse(localStorage.getItem("skyquest-records") || "[]");
  if (Array.isArray(saved)) records = saved.filter(r => r && typeof r.name === "string" && Number.isFinite(r.score));
} catch (_) {}
function image(name,x,y,w,h) {
  const img = images[name];
  if (img && img.complete && img.naturalWidth) ctx.drawImage(img,x,y,w,h);
}
function rect(color,x,y,w,h) { ctx.fillStyle=color; ctx.fillRect(x,y,w,h); }
function text(s,x,y,size,color="#fff",bold=false,align="center") {
  ctx.fillStyle=color; ctx.font=(bold?"bold ":"")+size+"px Arial";
  ctx.textAlign=align; ctx.textBaseline="middle"; ctx.fillText(String(s),x,y);
}
function circle(color,x,y,r) {
  ctx.fillStyle=color; ctx.beginPath(); ctx.arc(x,y,r,0,Math.PI*2); ctx.fill();
}
function setState(s) {
  state=s;
  const end = s==="victory" || s==="over", playing=s==="playing", askName=s==="menu" || end;
  primary.hidden=playing || s==="board";
  primary.textContent=s==="menu"?"Start flight":end?"Save score":"Next level";
  board.hidden=playing || s==="board" || end;
  menu.hidden=s==="menu" || playing;
  pilotLabel.hidden=!askName;
  difficultyLabel.hidden=s!=="menu";
  if (s==="board") loadLeaderboard();
  if (end) {
    pilot.value=pilotName || "PILOT";
    needNameReset=true;
  } else if (s==="menu" && needNameReset) {
    pilot.value="";
    pilotName="";
    needNameReset=false;
  }
  keys.clear();
}
function startLevel(n) {
  level=n; x=100; y=200; timer=30; spawn=0; spawnDelay=rand(1,3);
  spawnDelay*=DIFFICULTIES[difficulty].delay;
  coinTimer=0; coinDelay=rand(1,2.4); obstacles=[]; pickups=[]; bullets=[]; effects=[];
  noCoinFlash=0;
  repair(); setState("playing");
}
function start() {
  const name=pilot.value.trim().slice(0,14).toUpperCase();
  if (!name) { nameFlash=2.2; pilot.focus(); return; }
  pilotName=name; nameFlash=0;
  difficulty=difficultySelect.value; difficultySelect.blur();
  sessionRequest=startSession(difficulty);
  hp=100; coins=0; flash=0; noCoinFlash=0; result=""; startLevel(1);
}
function shoot() {
  if (state!=="playing") return;
  if (coins<1) { noCoinFlash=0.9; return; }
  coins-=1;
  bullets.push({x:x+82,y:y+44,speed:760});
}
function repair() {
  const chunks=Math.min(Math.floor((100-hp)/10),Math.floor(coins/10));
  if (chunks>0) { coins-=chunks*10; hp+=chunks*10; flash=1.4; }
}
function score(won) { return coins*50+Math.max(0,hp)*10+level*300+(won?500:0); }
function finalScore(won) { return Math.round(score(won)*DIFFICULTIES[difficulty].score); }
function save() {
  const name=pilot.value.trim().slice(0,14).toUpperCase() || pilotName || "PILOT";
  const won=state==="victory", s=finalScore(won), old=records.find(r=>r.name===name);
  if (!old) {
    records.push({name,score:s,difficulty,coins,hp,level,won,date:new Date().toLocaleDateString()});
    result="First flight recorded for "+name;
  } else if (s>old.score) {
    Object.assign(old,{score:s,difficulty,coins,hp,level,won,date:new Date().toLocaleDateString()});
    result="New personal best for "+name;
  } else result="Personal best remains "+old.score+" pts";
  try { localStorage.setItem("skyquest-records",JSON.stringify(records)); }
  catch (_) { result+=" (storage unavailable)"; }
  returnState=state; setState("board");
  sendResult({name, difficulty, baseScore:score(won), won, coins, hp, level});
}
function activate() {
  if (state==="menu") start();
  else if (state==="between") startLevel(level+1);
  else if (state==="over" || state==="victory") save();
  else if (state==="board") setState(returnState);
}
primary.onclick=activate;
board.onclick=()=>{returnState=state; result=""; setState("board");};
menu.onclick=()=>{result=""; setState("menu");};
const controls=["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","w","a","s","d"," ","Enter","Escape","l"];
window.addEventListener("keydown",e=>{
  const k=e.key.length===1?e.key.toLowerCase():e.key;
  if (e.target instanceof HTMLButtonElement && (k==="Enter" || k===" ")) return;
  if (e.target===pilot) {
    if (k==="Enter") { e.preventDefault(); activate(); }
    else if (k==="Escape") { e.preventDefault(); setState("menu"); }
    return;
  }
  if (e.target===difficultySelect) {
    if (k==="Enter") { e.preventDefault(); activate(); }
    return;
  }
  if (controls.includes(k)) e.preventDefault();
  keys.add(k);
  if (e.repeat) return;
  if (k==="Escape") setState("menu");
  else if (k===" " && state==="playing") shoot();
  else if (k==="Enter" || k===" ") activate();
  else if (k==="m" && state==="board") setState("menu");
  else if (k==="l" && ["menu","between"].includes(state)) {
    returnState=state; result=""; setState("board");
  }
});
window.addEventListener("keyup",e=>keys.delete(e.key.length===1?e.key.toLowerCase():e.key));
window.addEventListener("blur",()=>keys.clear());
canvas.addEventListener("mousedown",e=>{
  if (e.button===0 && state==="playing") shoot();
});
function spawnCoins() {
  let cy=rand(80,510), sx=W+40, f=Math.random();
  for (const o of obstacles) if (Math.abs(o.x-sx)<100 && Math.abs(o.y-cy)<60) cy=(cy+130)%430+80;
  const add=(cx,base)=>pickups.push({x:cx,base,y:base,phase:rand(0,Math.PI*2)});
  if (f<0.55) add(sx,cy);
  else if (f<0.70) for (let i=0;i<3;i++) add(sx+i*42,cy);
  else {
    const base=clamp(cy,120,470);
    for (let i=0;i<4;i++) add(sx+i*40,base-Math.sin(i/3*Math.PI)*45);
  }
}
function update(dt) {
  flash=Math.max(0,flash-dt);
  noCoinFlash=Math.max(0,noCoinFlash-dt);
  nameFlash=Math.max(0,nameFlash-dt);
  if (state!=="playing") return;
  timer-=dt;
  if (timer<=0) { timer=0; setState(level===3?"victory":"between"); return; }
  const down=(...ks)=>ks.some(k=>keys.has(k))?1:0;
  // Original movement is 7 pixels per frame at 60 fps.
  x=clamp(x+(down("d","ArrowRight")-down("a","ArrowLeft"))*420*dt,0,W-50);
  y=clamp(y+(down("s","ArrowDown")-down("w","ArrowUp"))*420*dt,60,H-70);
  spawn+=dt;
  if (spawn>=spawnDelay) {
    spawn=0;
    const ranges=[[1,3,200,400],[0.6,1.6,380,560],[0.4,1,520,680]][level-1];
    spawnDelay=rand(ranges[0],ranges[1])*DIFFICULTIES[difficulty].delay;
    const isRock=Math.random()<0.4;
    const speed=(isRock?rand(ranges[3]+40,ranges[3]+160):rand(ranges[2],ranges[3]))*DIFFICULTIES[difficulty].speed;
    obstacles.push({type:isRock?"rock":"obs1",x:W,y:rand(70,H-60),speed,hp:1});
  }
  coinTimer+=dt;
  if (coinTimer>=coinDelay) { coinTimer=0; coinDelay=rand(1,2.4); spawnCoins(); }
  for (const b of bullets) {
    b.x+=b.speed*dt;
    for (const o of obstacles) {
      if (o.remove) continue;
      if (b.x+8>o.x && b.x-8<o.x+50 && b.y+3>o.y && b.y-3<o.y+50) {
        b.remove=true; o.hp-=1;
        if (o.hp<=0) {
          o.remove=true;
          effects.push({x:o.x+25,y:o.y+25,t:0,dur:0.25});
        }
        break;
      }
    }
  }
  bullets=bullets.filter(b=>!b.remove && b.x<=W+20);
  for (const e of effects) e.t+=dt;
  effects=effects.filter(e=>e.t<e.dur);
  const hit={l:x+15,r:x+75,t:y+20,b:y+70};
  for (const o of obstacles) {
    o.x-=o.speed*dt;
    if (o.x<hit.r && o.x+50>hit.l && o.y<hit.b && o.y+50>hit.t) {
      o.remove=true; hp-=10; repair();
      if (hp<=0) { hp=0; setState("over"); return; }
    }
  }
  obstacles=obstacles.filter(o=>!o.remove && o.x>=-50);
  for (const c of pickups) {
    c.x-=250*dt; c.phase+=dt*4; c.y=c.base+Math.sin(c.phase)*4;
    const cx=clamp(c.x,hit.l-4,hit.r+4), cy=clamp(c.y,hit.t-4,hit.b+4);
    if (Math.hypot(c.x-cx,c.y-cy)<=16) { c.remove=true; coins++; repair(); }
  }
  pickups=pickups.filter(c=>!c.remove && c.x>=-32);
}
const clouds=[[-60,100,250,170],[200,40,130,90],[420,330,200,140],[650,100,180,120],[800,370,270,190],[520,50,150,100],[100,400,200,140],[750,270,120,80]];
const storm=[[-50,0,300,200],[200,50,250,170],[450,-30,350,230],[750,50,300,200],[50,350,250,170],[350,380,350,230],[700,350,300,200]];
function background() {
  if (level===1) {
    rect("#5abef5",0,0,W,H); image("Sun",775,-40,250,250);
    clouds.forEach(c=>image("whitecloud",...c));
  } else if (level===2) {
    rect("#232841",0,0,W,H); storm.forEach(c=>image("blackcloud",...c));
    image("lightning",425,50,450,500); image("lightning",-43,75,300,350);
  } else {
    const g=ctx.createLinearGradient(0,0,0,H);
    g.addColorStop(0,"#2d2369"); g.addColorStop(.5,"#d25578"); g.addColorStop(1,"#ffaa46");
    rect(g,0,0,W,H); circle("#ffbe5a",780,530,150); circle("#ffeb96",780,530,105);
    ctx.fillStyle="#7d377d";
    for (const [a,b,w,h] of [[80,110,240,40],[520,70,280,45],[780,190,200,35],[300,300,260,40],[40,430,220,35]]) {
      ctx.beginPath(); ctx.ellipse(a+w/2,b+h/2,w/2,h/2,0,0,Math.PI*2); ctx.fill();
    }
  }
}
function draw() {
  if (state==="menu") {
    rect("#5abef5",0,0,W,H);
    text("SKYQUEST",500,75,76,"#fff",true);
    text("Fly through three levels, dodge obstacles, and collect coins to repair your plane!",500,175,18);
    text("Every 10 HP lost costs 10 coins to repair.",500,205,18,"#fff08c");
    image("Plane",455,250,90,90);
    text("Enter your pilot name below, then press ENTER or click Start flight",500,405,22);
    if (nameFlash>0) text("Please enter your pilot name first!",500,435,20,"#ff5050",true);
    text("Press [L] to View High Score Leaderboard",500,468,24,"#ffd700");
    text("Controls: WASD / Arrow Keys   |   Space / Click: Shoot (1 coin)   |   Esc: Menu",500,530,18);
  } else if (state==="playing") {
    background();
    obstacles.forEach(o=>image(o.type,o.x,o.y,50,50));
    pickups.forEach(c=>image("Coin",c.x-16,c.y-16,32,32));
    for (const b of bullets) {
      rect("#ffd700",b.x-8,b.y-3,16,6);
      rect("#fff8c4",b.x-4,b.y-1.5,10,3);
    }
    for (const e of effects) {
      const p=e.t/e.dur;
      ctx.save(); ctx.globalAlpha=1-p; ctx.strokeStyle="#fff08c"; ctx.lineWidth=3;
      ctx.beginPath(); ctx.arc(e.x,e.y,10+p*22,0,Math.PI*2); ctx.stroke();
      ctx.restore();
    }
    image("Plane",x,y,90,90);
    rect("#141e30",0,0,W,54); rect("#375582",0,54,W,2);
    text("HP: "+hp+"/100",20,27,36,hp>40?"#50dc78":"#ff5050",true,"left");
    text("Coins: "+coins,230,27,36,"#ffd700",true,"left");
    text("LEVEL "+level,500,27,36,"#fff",true);
    text("Time: "+Math.ceil(timer)+"s",810,27,36,"#82cdff",true,"left");
    rect("#141e30",870,62,120,28);
    text(DIFFICULTIES[difficulty].label,930,76,18,"#fff",true);
    if (routes) {
      rect("#141e30",10,62,240,28);
      text(routes[level-1].from.ident+" to "+routes[level-1].to.ident+" | "+routes[level-1].distanceKm+" km",130,76,16,"#fff");
    }
    if (flash>0) {
      rect("#143c28",260,62,480,32);
      text("AUTO-REPAIR: coins used to restore HP!",500,78,18,"#78ffa0");
    } else if (noCoinFlash>0) {
      rect("#4a1f24",320,62,360,32);
      text("Need 1 coin to shoot!",500,78,18,"#ff9a9a");
    }
  } else if (state==="between") {
    rect("#1e5a3c",0,0,W,H);
    text("LEVEL "+level+" COMPLETE!",500,170,46,"#fff",true);
    text("Coins Collected: "+coins+"  |  Airframe HP: "+hp+"/100",500,260,24,"#ffd700");
    text("Every 10 HP repaired costs 10 coins.",500,310,18,"#c8f5dc");
    if (routes) {
      text("Landed at "+routes[level-1].to.name+", "+routes[level-1].to.country,500,350,18);
      text(tripText(),500,375,18,"#c8f5dc");
    }
    text("Press ENTER or SPACE to advance to Level "+(level+1),500,410,24);
    text("Press [L] for Leaderboard",500,480,18,"#82cdff");
  } else if (state==="victory" || state==="over") {
    const won=state==="victory";
    rect(won?"#144632":"#2d141e",0,0,W,H);
    text(won?"★ MISSION ACCOMPLISHED! ★":"FLIGHT FAILED - AIRFRAME DOWN",500,70,46,won?"#ffd700":"#ff5050",true);
    text(won?"You conquered all 3 flight levels!":"Plane went down on Level "+level+".",500,125,24);
    rect("#1c3028",230,160,540,130);
    text("Coins Gathered: "+coins,500,190,30,"#ffd700",true);
    text("Base "+score(won)+" x "+DIFFICULTIES[difficulty].score+" ("+DIFFICULTIES[difficulty].label+")",500,220,20,"#82cdff");
    text("TOTAL SCORE: "+finalScore(won).toLocaleString()+" PTS",500,250,30,"#fff",true);
    text("ENTER PILOT NAME BELOW THE GAME",500,330,24);
    if (routes) text(tripText(),500,385,18,"#c8f5dc");
    text("Press ENTER to Save & View Leaderboard",500,445,28,"#50dc78",true);
    text("Press ESC to return to Main Menu",500,510,18,"#aabed2");
  } else if (state==="board") {
    rect("#101a2c",0,0,W,H);
    text("SKYQUEST TOP 10 LEADERBOARD",500,45,40,"#ffd700",true);
    text(serverRecords?"Database records":"Local personal best records",500,85,18,"#82cdff");
    if (result) text(result,500,115,20,"#50dc78");
    rect("#19263e",120,140,760,395);
    text("Rank",165,160,18,"#82cdff"); text("Pilot",320,160,18,"#82cdff");
    text("Score",560,160,18,"#82cdff"); text("Coins",760,160,18,"#82cdff");
    text("Mode",670,160,18,"#82cdff");
    const top=[...(serverRecords || records)].sort((a,b)=>b.score-a.score).slice(0,10);
    if (!top.length) text("No flights recorded yet.",500,300,24);
    top.forEach((r,i)=>{
      const ry=190+i*33;
      text(i+1,165,ry,18); text(r.name,320,ry,18); text(r.score.toLocaleString(),560,ry,18); text(r.coins,760,ry,18);
      text((DIFFICULTIES[r.difficulty] || DIFFICULTIES.normal).label,670,ry,18);
    });
    text("Press ENTER or M for Main Menu",500,565,18);
  }
}
let last=0;
function frame(t) {
  const dt=last?Math.min((t-last)/1000,0.05):0; last=t;
  update(dt); draw(); requestAnimationFrame(frame);
}
setState("menu"); requestAnimationFrame(frame);

