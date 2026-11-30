import { ENTITIES, TERRAIN, blocksFootprint, validateWorld, worldSignature } from "./world.js";
import { createEmberSystem } from "./ember.js";

const DIR = { up:[0,-1], right:[1,0], down:[0,1], left:[-1,0] };
const FIXED_STEP = 1 / 60;
const DIST = (a, b) => Math.hypot(a.x-b.x, a.y-b.y);
const activeKeys = ["x","y","hp","dead","open","lit","read","phrase","bearing"];
const textFor = e => e.name || ENTITIES[e.kind].label;
const verbFor = e => e.note ? "引动" : e.dial ? "转镜" : e.kind==="crystal" && e.altar ? "吐纳" : ENTITIES[e.kind].verb;
const CULTIVATION_THRESHOLD = 30;

function runtimeEntity(def) {
  const entity = {...def};
  if (def.kind==="sluice") entity.open=def.initialOpen===true;
  if (def.kind === "slime") {
    entity.hp = 2 + (def.variant === 1 ? 1 : 0);
    entity.homeX = def.x;
    entity.homeY = def.y;
    entity.hit = 0;
    entity.dir = "down";
  }
  return entity;
}

// Each switch creates a new projection. Collision, minimap, renderer and camera
// see the same rows; the editable document and all unaffected rows are shared.
function tideProjection(map, switchId=null, requestedOpen=false) {
  const source=map.source, channels=source.tideworks?.channels;
  if (!channels?.length) return source;
  const tiles=source.tiles.slice();
  for (const channel of channels) {
    const dry=channel.when.every(rule=>
      (rule.id===switchId ? requestedOpen : map.byId.get(rule.id).open)===rule.open);
    if (!dry) continue;
    for (const [x,y] of channel.cells) {
      if (tiles[y]===source.tiles[y]) tiles[y]=tiles[y].slice();
      tiles[y][x]=channel.dryTile;
    }
  }
  return {...source,tiles};
}

export class Game {
  constructor(world, save) {
    this.world = validateWorld(world);
    this.signature = worldSignature(world);
    this.maps = new Map(world.scenes.map(scene => {
      const entities=scene.entities.map(runtimeEntity);
      const byId=new Map(entities.map(e=>[e.id,e]));
      const mutable=[];
      entities.forEach((e,index)=>{
        if (e.kind==="slime" || ENTITIES[e.kind].verb || e.note) mutable.push([e,runtimeEntity(scene.entities[index])]);
      });
      return [scene.id,{scene,source:scene,entities,byId,mutable,embers:createEmberSystem(scene,entities)}];
    }));
    this.atlasByScene=new Map();
    this.atlasByCell=new Map();
    for(const cell of world.atlas?.cells || []) {
      this.atlasByScene.set(cell.sceneId,cell); this.atlasByCell.set(cell.x+","+cell.y,cell);
    }
    this.visited=new Set([world.start.sceneId]);
    this.sceneId = world.start.sceneId;
    this.player = {x:world.start.x, y:world.start.y, dir:"down", hp:3, maxHp:3, swing:0, dash:0, hit:0, moving:false};
    this.inventory = {potion:1, coins:0};
    this.xp = 0;
    this.level = 1;
    this.journal = ["抵达" + this.scene.name + "，以外门弟子身份开始修行。"];
    this.dialogue = null;
    this.remainingLines = [];
    this.events = [];
    this.accumulator = 0;
    this.attackCooldown = 0;
    this.dashCooldown = 0;
    this.clock = 0;
    this.bells = [];
    for (const {scene,entities} of this.maps.values()) {
      for (const entity of entities) if (entity.kind === "bell") this.bells.push({entity,scene});
    }
    if (save && !this.restore(save)) this.notify("message", "存档与此世界不兼容，已从世界起点开始。");
    for (const map of this.maps.values()) {
      this.syncMechanisms(map.entities);
      map.scene=tideProjection(map);
    }
  }

  get scene() { return this.maps.get(this.sceneId).scene; }
  get actors() { return this.maps.get(this.sceneId).entities; }
  get ember() { return this.maps.get(this.sceneId).embers?.snapshot() || null; }
  get carriedFlame() {
    return this.ember?.carriedFlame || null;
  }
  get entities() { return this.actors.filter(e => !e.dead); }
  get relics() {
    return [...this.visited].flatMap(id=>this.maps.get(id).entities
      .filter(e=>e.kind==="chest"&&e.open&&e.reward?.relic).map(e=>e.reward.relic));
  }
  get rumors() {
    const entries=[];
    for(const [sceneId,map] of this.maps)for(const e of map.entities){
      if(e.kind==="chest" && e.rumor)entries.push({title:e.rumor.title,clue:e.rumor.clue,sceneId,sceneName:map.scene.name,done:!!e.open});
    }
    return entries;
  }
  get bellCount() { return this.bells.filter(({entity}) => entity.lit).length; }
  get bellTotal() { return this.bells.length; }
  get complete() { return this.bellTotal > 0 && this.bellCount === this.bellTotal; }
  get cultivation() {
    return {xp:this.xp, level:this.level, threshold:CULTIVATION_THRESHOLD,
      stageName:this.level===1 ? "炼气一层" : "炼气二层", next:this.level===1 ? "炼气二层" : null};
  }
  get swordRange() { return this.level===1 ? 1.72 : 2.35; }
  get hint() {
    if (this.dialogue) return this.remainingLines.length ? "继续对话" : "结束对话";
    const target = this.nearby();
    if (!target) return null;
    if(target.kind==="sluice")return (target.open?"关闭":"开启")+" · "+textFor(target);
    if (target.kind === "chest" && target.open) return "查看空匣";
    return verbFor(target) + " · " + textFor(target);
  }

  quest() {
    const next = this.bells.find(({entity}) => !entity.lit);
    const detail = next ? (next.entity.questHint || "前往" + next.scene.name + "，开启" + textFor(next.entity) + "。")
      : this.complete ? "地脉重新贯通，山门已经受护山大阵庇佑。" : "游历山门，参悟谷中灵晶。";
    return {
      title: this.complete ? "护山阵已重启" : "重启护山阵",
      detail, current: this.bellCount, total: this.bellTotal, complete: this.complete,
      steps: this.bells.map(({entity,scene}) => ({name:textFor(entity), done:!!entity.lit, scene:scene.name})),
    };
  }

  notify(type, text, remember=false, frequency) {
    this.events.push({type, text, frequency});
    if (remember && text) {
      this.journal.push(text);
      if (this.journal.length > 200) this.journal.shift();
    }
  }
  consumeEvents() { return this.events.splice(0); }
  gainCultivation(points, reason, type="pickup") {
    const before = this.xp;
    this.xp += points;
    let message = reason + " 修为 +" + points + "。";
    if (this.level===1 && before<CULTIVATION_THRESHOLD && this.xp>=CULTIVATION_THRESHOLD) {
      message += "气海已盈，前往聚气灵台即可突破。";
    }
    this.notify(type,message,true);
  }
  contemplate(crystal) {
    if (crystal.dial) {
      crystal.bearing=((crystal.bearing||0)+1)%4;
      this.notify("chime",textFor(crystal)+"转向"+["北","东","南","西"][crystal.bearing]+"。");
      return;
    }
    if (!crystal.altar) {
      if (crystal.read) {
        this.notify("message","晶中灵气已入经脉，待来日再悟。");
        return;
      }
      crystal.read=true;
      this.gainCultivation(3,"你从"+textFor(crystal)+"中引出一缕灵气。","chime");
      return;
    }
    if (this.level>1) {
      this.notify("message","你在灵台运转一个周天，炼气二层的境界已然稳固。");
      return;
    }
    if (this.xp<CULTIVATION_THRESHOLD) {
      this.talk(textFor(crystal),["灵台照见气海：尚缺 " + (CULTIVATION_THRESHOLD-this.xp) +
        " 点修为。开启阵眼、参悟灵晶、为云狐驱散妖雾，皆可积累修为。"]);
      return;
    }
    this.level=2;
    this.player.maxHp=4;
    this.player.hp=this.player.maxHp;
    this.notify("complete","突破炼气二层！气血上限升至四重，剑气可至两步之外。",true);
  }
  talk(speaker, lines) {
    const [text, ...remaining] = lines;
    this.remainingLines = remaining;
    this.dialogue = {speaker, text};
    this.player.moving = false;
  }

  nearby() {
    const [fx,fy] = DIR[this.player.dir];
    let best=null, bestScore=Infinity;
    for (const e of this.actors) {
      if (e.dead || !verbFor(e)) continue;
      const dx=e.x-this.player.x, dy=e.y-this.player.y, dist=Math.hypot(dx,dy);
      if (dist > 1.47) continue;
      if (!this.lineClear(this.player,e)) continue;
      const score = dist - (dx*fx+dy*fy)*.24;
      if (score < bestScore) { best=e; bestScore=score; }
    }
    return best;
  }

  lineClear(a,b) {
    // Interaction cannot cross walls diagonally, including a one-tile ruin gate.
    for (let i=1;i<5;i++) {
      const x=Math.round(a.x+(b.x-a.x)*i/5), y=Math.round(a.y+(b.y-a.y)*i/5);
      if (TERRAIN[this.scene.tiles[y]?.[x]]?.blocked) return false;
    }
    return true;
  }

  canStand(x,y,ignore=null,radius=.17,map=this.maps.get(this.sceneId)) {
    for (const dy of [-radius,radius]) {
      for (const dx of [-radius,radius]) {
        const tile=map.scene.tiles[Math.floor(y+dy+.5)]?.[Math.floor(x+dx+.5)];
        if (!tile || TERRAIN[tile].blocked) return false;
      }
    }
    for (const e of map.entities) {
      if (e !== ignore && blocksFootprint(e,x,y,radius)) return false;
    }
    return true;
  }
  move(actor, dx, dy) {
    const fromX=Math.round(actor.x),fromY=Math.round(actor.y);
    const x=actor.x+dx, y=actor.y+dy;
    if (dx && this.canStand(x,actor.y,actor)) actor.x=x;
    if (dy && this.canStand(actor.x,y,actor)) actor.y=y;
    if(actor!==this.player)return;
    const tx=Math.round(actor.x),ty=Math.round(actor.y);
    if(tx===fromX && ty===fromY)return;
    const embers=this.maps.get(this.sceneId).embers;
    if(embers)this.emitEmberEvents(embers.step({x:tx,y:ty,tile:this.scene.tiles[ty]?.[tx],biome:this.scene.biome}));
  }
  emitEmberEvents(events) {
    for(const e of events||[])this.notify(e.type,e.text,!!e.remember,e.frequency);
  }
  crossEdge(dx,dy) {
    const cell=this.atlasByScene.get(this.sceneId);
    if(!cell)return false;
    const {x,y}=this.player, {width,height}=this.scene;
    const ex=dx<0 && x<=-.26 ? -1 : dx>0 && x>=width-.74 ? 1 : 0;
    const ey=ex ? 0 : dy<0 && y<=-.26 ? -1 : dy>0 && y>=height-.74 ? 1 : 0;
    if(!ex && !ey)return false;
    const next=this.atlasByCell.get((cell.x+ex)+","+(cell.y+ey));
    if(!next)return false;
    const map=this.maps.get(next.sceneId), dest=map.scene;
    const projected=(v,from,to)=>Math.max(0,Math.min(to-1,(v+.5)*to/from-.5));
    const tx=ex>0?0:ex<0?dest.width-1:projected(x,width,dest.width);
    const ty=ey>0?0:ey<0?dest.height-1:projected(y,height,dest.height);
    if(!this.canStand(tx,ty,null,.17,map))return false;
    this.travel({sceneId:next.sceneId,x:tx,y:ty},this.player.dir);
    return true;
  }
  update(dt, input={}) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    if (this.dialogue) { this.accumulator=0; return; }
    this.accumulator += Math.min(dt,.12);
    while (this.accumulator + 1e-9 >= FIXED_STEP) {
      this.tick(input);
      this.accumulator -= FIXED_STEP;
    }
  }
  tick(input) {
    const p=this.player,dt=FIXED_STEP;
    this.clock += dt;
    for (const key of ["swing","dash","hit"]) p[key]=Math.max(0,p[key]-dt);
    this.attackCooldown=Math.max(0,this.attackCooldown-dt);
    this.dashCooldown=Math.max(0,this.dashCooldown-dt);
    let dx=Number(input.x)||0, dy=Number(input.y)||0;
    const length=Math.hypot(dx,dy);
    p.moving = length>0 || p.dash>0;
    if (p.dash>0) [dx,dy]=DIR[p.dir];
    else if (length>0) {
      dx/=length; dy/=length;
      p.dir=Math.abs(dx)>Math.abs(dy) ? (dx>0?"right":"left") : (dy>0?"down":"up");
    }
    const speed = p.dash>0 ? 10 : 3.7;
    this.move(p,dx*speed*dt,dy*speed*dt);
    if ((dx || dy) && this.crossEdge(dx,dy)) return;
    for (const e of this.actors) {
      if (e.kind!=="slime" || e.dead) continue;
      e.hit=Math.max(0,e.hit-dt);
      const dist=DIST(e,p), homeDist=Math.hypot(e.x-e.homeX,e.y-e.homeY);
      const chasing=dist<4.7 && homeDist<7 && this.lineClear(e,p);
      const tx=chasing?p.x:e.homeX, ty=chasing?p.y:e.homeY;
      const way=Math.hypot(tx-e.x,ty-e.y);
      e.moving=way>.15 && e.hit<=0;
      if (e.moving) {
        const vx=(tx-e.x)/way, vy=(ty-e.y)/way;
        e.dir=Math.abs(vx)>Math.abs(vy)?(vx>0?"right":"left"):(vy>0?"down":"up");
        const speed=(chasing ? (e.variant===1?1.35:1.05) : .72)*dt;
        this.move(e,vx*speed,vy*speed);
      }
      if (DIST(e,p)<.68 && p.hit<=0 && p.dash<=0 && e.hit<=0) {
        this.hurt(e);
        if (p.hp===p.maxHp) break;
      }
    }
  }
  hurt(attacker) {
    const p=this.player;
    p.hp--; p.hit=1.35;
    this.notify("hurt","护体真气受损");
    if (p.hp>0) {
      const dist=DIST(p,attacker)||1;
      this.move(p,.27*(p.x-attacker.x)/dist,.27*(p.y-attacker.y)/dist);
      return;
    }
    this.travel(this.world.start);
    p.hp=p.maxHp;
    this.notify("message","护山玉符将你带回山门。修为、储物袋与镇脉法印均已保留。",true);
  }
  dash() {
    if (this.dialogue || this.dashCooldown>0) return false;
    this.dashCooldown=.78;
    this.player.dash=.18;
    this.notify("dash");
    return true;
  }
  attack() {
    if (this.dialogue || this.attackCooldown>0) return false;
    const p=this.player, [fx,fy]=DIR[p.dir];
    p.swing=.22; this.attackCooldown=.32;
    this.notify("strike");
    for (const e of this.actors) {
      if (e.dead || !["slime","pot"].includes(e.kind)) continue;
      const dx=e.x-p.x, dy=e.y-p.y;
      if (Math.hypot(dx,dy)>this.swordRange || dx*fx+dy*fy<-.18 || !this.lineClear(p,e)) continue;
      if (e.kind === "pot") {
        if (e.note) this.playNote(e); else this.smash(e);
        continue;
      }
      e.hp--; e.hit=.24;
      if (e.hp<=0) {
        e.dead=true; this.inventory.coins+=2;
        this.gainCultivation(5,"你驱散了"+textFor(e)+"身上的妖雾，得到 2 枚灵石。");
      } else this.move(e,fx*.28,fy*.28);
    }
    return true;
  }
  smash(e) {
    if (e.dead) return;
    e.dead=true; this.inventory.coins++;
    this.notify("pickup","玉壶里藏着 1 枚灵石。",true);
  }
  usePotion() {
    if (this.dialogue) return false;
    if (!this.inventory.potion) { this.notify("message","储物袋里的回春丹用完了。"); return false; }
    if (this.player.hp>=this.player.maxHp) { this.notify("message","气血充盈，回春丹已留在储物袋中。"); return false; }
    this.inventory.potion--; this.player.hp=this.player.maxHp;
    this.notify("pickup","服下回春丹，气血恢复。",true);
    return true;
  }
  grantReward(reward) {
    this.inventory.potion+=reward.potion||0;
    this.inventory.coins+=reward.coins||0;
    const items=[];
    if(reward.relic)items.push(reward.relic);
    if(reward.potion)items.push("回春丹 ×"+reward.potion);
    if(reward.coins)items.push("灵石 ×"+reward.coins);
    this.notify("pickup",items.length?"获得"+items.join("、")+"。":"打开了空匣。",true);
  }
  tideReport() {
    const channels=this.scene.tideworks?.channels || [];
    return channels.map(channel=>{
      const [x,y]=channel.cells[0], dry=this.scene.tiles[y][x]===channel.dryTile;
      return (channel.name||channel.id)+(dry?"已露出":"没于水下");
    }).join("，");
  }
  turnSluice(e) {
    const map=this.maps.get(this.sceneId),requested=!e.open;
    const next=tideProjection(map,e.id,requested);
    const hasStandingWater=(actor,radius)=>{
      for(const xd of [-radius,radius])for(const yd of [-radius,radius]){
        const x=Math.floor(actor.x+xd+.5),y=Math.floor(actor.y+yd+.5);
        if(map.scene.tiles[y]?.[x]!=="water" && next.tiles[y]?.[x]==="water")return true;
      }
      return false;
    };
    if(hasStandingWater(this.player,.17)||map.entities.some(a=>!a.dead&&
      ["crate","npc","slime"].includes(a.kind)&&hasStandingWater(a,a.kind==="crate"?.4:.17))) {
      this.notify("message","回水会淹没仍有人或重物停留的浅道。请先撤回干岸，再调闸。");
      return;
    }
    e.open=requested;
    map.scene=next;
    const report=this.tideReport();
    this.notify("tide",textFor(e)+(requested?"开启":"关闭")+"。"+(report?report+"。":""));
  }
  travel(target,dir="down") {
    this.maps.get(this.sceneId).embers?.leave();
    this.sceneId=target.sceneId;
    const firstVisit=!this.visited.has(this.sceneId);
    this.visited.add(this.sceneId);
    Object.assign(this.player,{x:target.x,y:target.y,moving:false,dir,swing:0,dash:0});
    this.dialogue=null;
    this.remainingLines=[];
    this.notify("travel","抵达" + this.scene.name,firstVisit);
  }
  syncMechanisms(actors=this.actors) {
    for (const e of actors) if (e.kind==="plate") {
      e.active=actors.some(other => other.kind==="crate" && other.x===e.x && other.y===e.y);
    }
    for (const e of actors) if (e.kind==="gate") {
      e.open=actors.some(other => other.id===e.link && other.active);
    }
  }
  push(e) {
    const rx=e.x-this.player.x, ry=e.y-this.player.y;
    const [dx,dy]= Math.abs(rx)>Math.abs(ry) ? [Math.sign(rx),0] : [0,Math.sign(ry)];
    const x=e.x+dx, y=e.y+dy;
    if (!this.canStand(x,y,e,.38)) { this.notify("message","前路受阻，换个方向推动。"); return; }
    e.x=x; e.y=y;
    this.syncMechanisms();
    const plate=this.actors.find(obj=>obj.kind==="plate" && obj.x===x && obj.y===y);
    this.notify(plate?"chime":"message",plate?"阵盘沉下，封灵石门随之开启。":textFor(e)+"移动了一格。",!!plate);
  }
  playNote(instrument) {
    let response = textFor(instrument) + "应声而鸣：“" + instrument.note + "。”";
    for (const bell of this.actors) {
      if (!bell.melody?.includes(instrument.id) || bell.lit) continue;
      if (bell.link && !this.actors.some(e=>e.id===bell.link && (e.read || e.active))) continue;
      const index = bell.phrase || 0;
      if (index >= bell.melody.length) continue;
      const matched = bell.melody[index] === instrument.id;
      bell.phrase = matched ? index + 1 : (bell.melody[0] === instrument.id ? 1 : 0);
      if (bell.phrase === bell.melody.length) response += " 声纹合为一脉，流入" + textFor(bell) + "。";
      else if (matched) response += " " + textFor(bell) + "亮起了第 " + bell.phrase + " 道纹路。";
      else response += " 阵相未合，请循剑谱的次序重试。";
    }
    this.notify("chime",response,false,ENTITIES[instrument.kind].pitch || 440);
  }
  interact() {
    if (this.dialogue) {
      if (this.remainingLines.length) this.dialogue={...this.dialogue,text:this.remainingLines.shift()};
      else this.dialogue=null;
      return;
    }
    const e=this.nearby();
    if (!e) { this.notify("message","靠近同门或阵器即可交互。"); return; }
    if(e.ember) {
      const result=this.maps.get(this.sceneId).embers?.interact(e);
      if(result?.handled) {
        this.emitEmberEvents(result.events);
        if(result.reward)this.grantReward(result.reward);
        return;
      }
    }
    if (e.note) { this.playNote(e); return; }
    const name=textFor(e);
    switch(e.kind) {
      case "sluice": this.turnSluice(e); break;
      case "brazier": this.notify("message","盏中尚无可传的火种。");break;
      case "gauge": this.talk(name,[this.tideReport()||"水尺平稳，附近没有可调节的水道。"]); break;
      case "house": case "cottage": case "exit": case "shrine":
        if (e.target) this.travel(e.target);
        else this.notify("message","这道入口暂未开放。");
        break;
      case "sign": case "book": case "npc": case "landmark": {
        if (e.action==="resetCrates") {
          for (const box of this.actors.filter(obj=>obj.kind==="crate")) {
            const home=this.scene.entities.find(obj=>obj.id===box.id);
            box.x=home.x; box.y=home.y;
          }
          this.syncMechanisms();
        }
        if (!e.read) this.notify("message",e.kind==="npc"?"结识"+name+"。":"读过"+name+"。",true);
        e.read=true;
        this.talk(name,e.lines?.length ? e.lines : [e.kind==="npc"?"道友，修行路上珍重。":"石面留着一道前人的剑痕。"]);
        break;
      }
      case "bell": {
        if (e.lit) { this.notify("chime",name+"已经结印，地气流转如常。"); break; }
        const missing=e.waymarks?.filter(ref=>!this.maps.get(ref.sceneId).byId.get(ref.id).read);
        if(missing?.length) {
          this.talk(name,["潮纹尚缺 "+missing.length+" 道。去"+missing.map(r=>this.maps.get(r.sceneId).scene.name+"的"+textFor(this.maps.get(r.sceneId).byId.get(r.id))).join("、")+"读碑取印。"]);
          break;
        }
        if(e.alignments?.some(r=>(this.maps.get(this.sceneId).byId.get(r.id).bearing||0)!==r.bearing)) {
          this.talk(name,[e.clue||"天镜尚未对准星位。"]);
          break;
        }
        if(e.guardians?.some(id=>!this.maps.get(this.sceneId).byId.get(id).dead)) {
          this.talk(name,[e.clue||"阵中妖雾未散。先为守阵灵兽驱邪，再来结印。"]);
          break;
        }
        const link=e.link && this.actors.find(obj=>obj.id===e.link);
        if (link && !(link.active || link.read)) {
          this.talk(name,[e.clue || "阵眼仍被封印，需先接通阵脉。"]); break;
        }
        if (e.melody && (e.phrase || 0) < e.melody.length) {
          this.talk(name,["阵眼上的剑纹已亮起 " + (e.phrase || 0) + " / " + e.melody.length + " 道。依剑谱指示，引动阵器校准阵相。"]); break;
        }
        e.lit=true;
        this.gainCultivation(12,"开启"+name+"，结成镇脉法印。","chime");
        this.talk(name,e.lines?.length ? e.lines : ["一道镇脉法印应声结成。"]);
        if (this.complete) this.notify("complete","镇脉法印归位，护山大阵重新开启。",true);
        break;
      }
      case "crystal": this.contemplate(e); break;
      case "well": case "bed":
        this.player.hp=this.player.maxHp;
        this.notify("pickup",e.kind==="well"?"饮下灵泉，气血恢复。":"凝神调息后，气血充盈。"); break;
      case "chest": {
        if (e.open) { this.notify("message","储物匣已经空了。"); break; }
        e.open=true;
        this.grantReward(e.reward || {potion:1,coins:3});break;
      }
      case "crate": this.push(e); break;
      case "plate": this.notify("message",e.active?"太极阵盘已和地脉接通。":"将重物推上阵盘，便能接通地脉。"); break;
      case "gate": this.notify("message",e.open?"封灵石门已经开启。":"符封紧闭。附近阵盘与石门上的纹路呼应。"); break;
      case "pot": this.smash(e); break;
    }
  }

  save() {
    const changes=[];
    for (const sceneId of this.visited) {
      this.maps.get(sceneId).mutable.forEach(([e,base])=>{
        const fields={};
        for (const key of activeKeys) {
          if (key==="open" && e.kind==="gate") continue; // Derived from its pressure plate.
          if (e[key]!==base[key] && e[key]!==undefined) fields[key]=e[key];
        }
        if (Object.keys(fields).length) changes.push({sceneId,id:e.id,fields});
      });
    }
    const {x,y,hp,dir}=this.player;
    return {version:1,worldId:this.world.id,signature:this.signature,sceneId:this.sceneId,visited:[...this.visited],
      player:{x,y,hp,dir},cultivation:{xp:this.xp,level:this.level},inventory:{...this.inventory},changes,journal:[...this.journal]};
  }
  restore(save) {
    if (save.version!==1 || save.worldId!==this.world.id || save.signature!==this.signature) return false;
    const scene=this.maps.get(save.sceneId)?.scene, p=save.player, inv=save.inventory;
    if(save.visited!=null && (!Array.isArray(save.visited)||save.visited.some(id=>!this.maps.has(id))))return false;
    const cultivation=save.cultivation ?? {xp:0,level:1};
    if (![1,2].includes(cultivation.level) || !Number.isSafeInteger(cultivation.xp) ||
        cultivation.xp<0 || (cultivation.level===2 && cultivation.xp<CULTIVATION_THRESHOLD)) return false;
    const maxHp=cultivation.level===2 ? 4 : 3;
    const isPosition=(x,y,s)=>Number.isFinite(x)&&Number.isFinite(y)&&x>-.5&&y>-.5&&x<s.width-.5&&y<s.height-.5;
    if (!scene || !p || !isPosition(p.x,p.y,scene) || !Object.hasOwn(DIR,p.dir) ||
        !Number.isInteger(p.hp) || p.hp<1 || p.hp>maxHp || !inv ||
        ![inv.coins,inv.potion].every(n=>Number.isSafeInteger(n)&&n>=0) ||
        !Array.isArray(save.journal) || save.journal.length>200 || !save.journal.every(line=>typeof line==="string") ||
        !Array.isArray(save.changes)) return false;
    const pending=[];
    for (const delta of save.changes) {
      const map=this.maps.get(delta?.sceneId), entity=map?.byId.get(delta.id);
      if (!entity || !delta.fields || typeof delta.fields!=="object") return false;
      const fields=delta.fields;
      for (const [key,val] of Object.entries(fields)) {
        if (!activeKeys.includes(key)) return false;
        if (key==="x" || key==="y") {
          if (!["slime","crate"].includes(entity.kind) || !Number.isFinite(val) || (entity.kind==="crate"&&!Number.isInteger(val))) return false;
        } else if (key==="hp") {
          if (entity.kind!=="slime" || !Number.isInteger(val) || val<0 || val>3) return false;
        } else if (key==="phrase") {
          if (!entity.melody || !Number.isInteger(val) || val<0 || val>entity.melody.length) return false;
        } else if (key==="bearing") {
          if (!entity.dial || !Number.isInteger(val) || val<0 || val>3)return false;
        } else if (typeof val!=="boolean") return false;
      }
      if (!isPosition(fields.x??entity.x,fields.y??entity.y,map.scene)) return false;
      pending.push([entity,fields]);
    }
    const currentMap=this.maps.get(save.sceneId);
    if(currentMap.source.tideworks) {
      // Tide changes and location must describe the same navigable snapshot.
      const byId=new Map(currentMap.byId);
      for(const [entity,fields] of pending)if(byId.get(entity.id)===entity&&entity.kind==="sluice") {
        byId.set(entity.id,{...entity,...fields});
      }
      const projection=tideProjection({...currentMap,byId});
      for(const dx of [-.17,.17])for(const dy of [-.17,.17]){
        if(projection.tiles[Math.floor(p.y+dy+.5)]?.[Math.floor(p.x+dx+.5)]==="water")return false;
      }
    }
    for (const [entity,fields] of pending) Object.assign(entity,fields);
    this.sceneId=save.sceneId;
    this.visited=new Set([this.world.start.sceneId,...(save.visited||[]),...save.changes.map(d=>d.sceneId),save.sceneId]);
    this.level=cultivation.level;
    this.xp=cultivation.xp;
    Object.assign(this.player,{x:p.x,y:p.y,hp:p.hp,maxHp,dir:p.dir});
    this.inventory={potion:inv.potion,coins:inv.coins};
    this.journal=[...save.journal];
    return true;
  }
}
