import { Game } from "./game.js";
import { loadDefaultWorld, validateDraftWorld, validateWorld, worldSignature } from "./world.js";
import { Editor } from "./editor.js";
import { drawWorld } from "./render.js";
import { drawItem, artReady } from "./art.js";
import { drawMap, clearMap } from "./minimap.js";
import { clearAtlas, direction, paintAtlas, surfaceFor, trail } from "./atlas.js";
import { mountAtlasPanel } from "./atlas-panel.js";
import { paintTideSelection } from "./tide-editor.js";
import { readDraftDocument, readRecord, writeRecords } from "./storage.js";
import { playSound, soundOn, toggleSound } from "./audio.js";
import { icon, fillIcons } from "./icons.js";

const $ = selector=>document.querySelector(selector);
const canvas=$("#world-canvas"),stage=$("#stage"),overlay=$("#overlay"),overlayBody=$("#overlay-body");
const held=new Set(),directions=new Set();
let world,game,editor,draft,adventure,family,mode="play",camera,lastFrame=0,lastInterface=0,noticeTimer,draftTimer;
let viewportKey="",lastQuest="",lastHearts="",storageWorking=true,dirtyProgress=false,lastSavedAt=0,pendingFinale=false;
const keyMoves={KeyW:"up",ArrowUp:"up",KeyA:"left",ArrowLeft:"left",KeyS:"down",ArrowDown:"down",KeyD:"right",ArrowRight:"right"};
const encode=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const clamp=(n,a,b)=>Math.max(a,Math.min(n,b));
const currentScene=()=>mode==="edit"?editor.scene:game.scene;
const displayedWorld=()=>mode==="edit"?editor.world:game.world;
let destination=null,disposeMapPanel;
const status=text=>{$("#save-status").textContent=text;};
function drawItems(root){
  root.querySelectorAll("canvas[data-item]").forEach(c=>{
    c.width=48;c.height=48;drawItem(c,c.dataset.item);
  });
}
function report(text){
  if(!text)return;const n=$("#notice");n.textContent=text;n.hidden=false;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>n.hidden=true,3000);
}
function storageError(){storageWorking=false;status("存储不可用");report("浏览器存储不可用，可在编辑器导出世界文件。");}
function saveAdventure(){
  if(!adventure||!storageWorking||!dirtyProgress)return;
  dirtyProgress=false;lastSavedAt=performance.now();
  return writeRecords({["game/"+adventure.signature]:adventure.save()}).then(()=>{if(mode==="play")status("进度已保存");}).catch(storageError);
}
let fullDraftPending=true,draftDirty=false;
const changedScenes=new Set();
function queueDraftChanges(detail){
  draftDirty=true;
  if(!detail?.sceneIds)fullDraftPending=true;
  else for(const id of detail.sceneIds)changedScenes.add(id);
}
function draftParts(source,all){
  const {scenes,...header}=source;
  const parts={[family+"/draft/index"]:{header,sceneIds:scenes.map(s=>s.id)}};
  for(const scene of scenes)if(all||changedScenes.has(scene.id))parts[family+"/draft/scene/"+scene.id]=scene;
  return parts;
}
function storeDraft(){
  if(!storageWorking||!editor||!draftDirty)return;
  const parts=draftParts(editor.world,fullDraftPending);
  fullDraftPending=false;draftDirty=false;changedScenes.clear();
  return writeRecords(parts).then(()=>{if(mode==="edit"&&!draftDirty)status("草稿已保存");}).catch(storageError);
}
function changed(source,detail){
  draft=editor.world;clearAtlas(draft);
  for(const id of detail?.sceneIds||[editor.scene.id]){
    const scene=draft.scenes.find(s=>s.id===id);if(scene)clearMap(scene);
  }
  queueDraftChanges(detail);
  status("草稿已修改");clearTimeout(draftTimer);draftTimer=setTimeout(storeDraft,850);
}
function makeEditor(source){
  const ed=new Editor(source,{
    onChange:changed,
    onPlay:source=>switchMode("test",source),
    onSave:()=>commitWorld(),
    onExport:source=>exportWorld(source||editor.world),
    onImport:source=>{validateWorld(source);editor=makeEditor(source);editor.mount($("#editor-tools"));viewportKey="";changed();report("已导入世界草稿");},
    onMessage:report
  });
  return ed;
}
function exportWorld(source){
  try{validateWorld(source);const blob=new Blob([JSON.stringify(source,null,2)],{type:"application/json"});const a=document.createElement("a");a.href=URL.createObjectURL(blob);a.download=(source.name||"青岚谷")+".json";a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);report("已导出世界 JSON");}catch(err){report(err.message);}
}
async function commitWorld(){
  if(!editor)return;
  try{
    const snapshot=structuredClone(validateWorld(editor.world)),signature=worldSignature(snapshot);
    const saved=signature===adventure.signature?adventure.save():await readRecord("game/"+signature);
    const replacement=new Game(snapshot,saved);
    await writeRecords({[family+"/world"]:snapshot,...draftParts(snapshot,true),["game/"+adventure.signature]:adventure.save()});
    world=snapshot;draft=snapshot;adventure=replacement;status("世界已保存");report("世界已保存，可通过“山海游历”进入。");
  }catch(err){report("保存失败 · "+err.message);}
}
function clearInput(){held.clear();directions.clear();}
function closeNav(){$("#sidebar").classList.remove("open");}
function switchMode(next,source){
  if(!game)return;
  clearInput();closeNav();if(overlay.open)overlay.close();
  pendingFinale=false;
  if(mode==="play")saveAdventure();
  if(next==="edit"){
    if(!editor){editor=makeEditor(draft||world);editor.mount($("#editor-tools"));}
    status(storageWorking?"编辑草稿":"存储不可用");
  }else if(next==="test"){
    try{game=new Game(structuredClone(validateWorld(source||editor.world)));}catch(err){report(err.message);return;}
    status("试玩模式");
  }else{game=adventure;status(storageWorking?"本地存档":"存储不可用");}
  mode=next;const editing=mode==="edit",testing=mode==="test";
  document.body.classList.toggle("editing",editing);
  $("#editor-tools").classList.toggle("hidden",!editing);$("#play-info").classList.toggle("hidden",editing);
  $(".key-hints").classList.toggle("hidden",editing);$(".edit-hints").classList.toggle("hidden",!editing);
  $("#save-world").classList.toggle("hidden",!editing);
  $("#atlas-open").classList.toggle("hidden",editing);
  for(const id of ["hud","weather","interaction","dialogue"])$("#"+id).classList.toggle("hidden",editing||id==="interaction"||id==="dialogue");
  $("#switch-mode").innerHTML=icon(editing?"play":testing?"layers":"edit")+"<span>"+(editing?"试玩世界":testing?"返回编辑器":"编辑世界")+"</span>";
  $("#view-en").textContent=editing?"WORLD EDITOR":testing?"PLAYTEST":"SHANHAI ATLAS";
  $("#crumb-page").textContent=editing?"关卡编辑器":testing?"关卡试玩":"山海游历";
  document.querySelectorAll(".nav-item").forEach(el=>{const active=el.dataset.page===(editing||testing?"edit":"play");el.classList.toggle("active",active);if(active)el.setAttribute("aria-current","page");else el.removeAttribute("aria-current");});
  viewportKey="";lastQuest="";lastInterface=0;syncInterface();stage.focus({preventScroll:true});
}
function getCamera(scene){
  const aspect=stage.clientWidth/Math.max(1,stage.clientHeight);
  const wanted=stage.clientWidth<525?Math.min(21,15.6*aspect):30;
  const cols=Math.min(scene.width,wanted,scene.height*aspect),rows=cols/aspect;
  if(mode==="edit"){
    const k=[scene.id,cols,rows].join("/");
    if(k!==viewportKey){editor.setViewport(cols,rows);viewportKey=k;}
    return editor.view.camera;
  }
  return {x:clamp(game.player.x+.5-cols/2,0,Math.max(0,scene.width-cols)),y:clamp(game.player.y+.5-rows/2,0,Math.max(0,scene.height-rows)),cols,rows};
}
function syncInterface(){
  const sc=currentScene(),edit=mode==="edit";
  const flame=edit?null:game.carriedFlame;
  $("#flame-meter").classList.toggle("hidden",!flame);
  if(flame){
    $("#flame-fill").style.width=Math.min(100,100*flame.remaining/flame.max)+"%";
    $("#flame-range").textContent=Math.ceil(flame.remaining)+" 格";
  }
  $("#page-title").textContent=edit?"关卡编辑器":sc.name;
  $("#place-name").textContent=sc.id==="valley"?"青岚山门":sc.name;$("#mini-name").textContent=sc.name;
  const cultivation=game.cultivation;
  if(cultivation){
    $("#rank-name").textContent=cultivation.stageName;
    $("#rank-caption").textContent=cultivation.level>1?"境界已稳固 · 修为 "+cultivation.xp:"修为 "+cultivation.xp+" / "+cultivation.threshold;
    $("#rank-fill").style.width=(cultivation.level>1?100:Math.min(100,100*cultivation.xp/cultivation.threshold))+"%";
  }
  const pos=edit?(editor.hover||{x:Math.round(editor.view.camera.x),y:Math.round(editor.view.camera.y)}):game.player;
  $("#mini-coords").textContent=String(Math.round(pos.x)).padStart(2,"0")+" , "+String(Math.round(pos.y)).padStart(2,"0");
  const displayed=displayedWorld(),cells=displayed.atlas?.cells;
  if(cells?.length){
    paintAtlas($("#mini-map"),displayed,{sceneId:sc.id,player:edit?null:game.player,target:destination,visited:game.visited,mini:true});
    const count=cells.filter(c=>game.visited?.has?.(c.sceneId)).length;
    $("#explored-count").textContent=edit?"地表分区 · "+cells.length+" 处":"游历 "+count+" / "+cells.length+" 处地界";
  }else{$("#explored-count").textContent="";drawMap($("#mini-map"),sc,edit?null:game.player,camera||getCamera(sc));}
  const guide=$("#travel-guide"),here=surfaceFor(displayed,sc.id),route=!edit&&destination?trail(displayed,here?.sceneId,destination):[];
  guide.classList.toggle("hidden",!route.length);
  if(route.length){
    const target=displayed.scenes.find(s=>s.id===destination)?.name||"";
    guide.textContent=route.length===1?"已抵达 · "+target:"前往"+target+" · 向"+direction(route[0],route[1]);
  }
  if(edit)return;
  const {hp,maxHp}=game.player,pair=hp+"/"+maxHp;
  if(lastHearts!==pair){lastHearts=pair;$("#hearts").innerHTML=Array.from({length:maxHp},(_,i)=>'<i class="heart'+(i>=hp?' empty':'')+'"></i>').join("");$("#hearts").setAttribute("aria-label","生命 "+pair);}
  $("#coin-value").textContent=String(game.inventory.coins).padStart(2,"0");
  $("#weather").classList.toggle("hidden",sc.theme==="interior"||sc.theme==="ruin"||sc.tiles[0]?.includes("wall"));
  const quest=game.quest(),questKey=JSON.stringify([quest.title,quest.detail,quest.current,quest.total]);
  if(questKey!==lastQuest){lastQuest=questKey;$("#quest-name").textContent=quest.title;$("#quest-detail").textContent=quest.detail;$("#quest-count").textContent=quest.current+" / "+quest.total;$("#quest-progress").innerHTML=quest.steps.map(s=>'<i class="'+(s.done?'done':'')+'"></i>').join("");}
  const dialog=game.dialogue;$("#dialogue").classList.toggle("hidden",!dialog);
  if(dialog){$("#speaker").textContent=dialog.speaker;$("#dialogue-text").textContent=dialog.text;}
  const hint=dialog?null:game.hint;
  $("#interaction").classList.toggle("hidden",!hint);if(hint)$("#interaction").innerHTML="<kbd>E</kbd>"+encode(hint);
}
function frame(t){
  const dt=lastFrame?Math.min((t-lastFrame)/1000,.08):0;lastFrame=t;
  const sc=currentScene();
  if(mode!=="edit"&&!overlay.open&&!document.hidden){
    const down=dir=>directions.has(dir)||Object.keys(keyMoves).some(k=>keyMoves[k]===dir&&held.has(k));
    const x=Number(down("right"))-Number(down("left")),y=Number(down("down"))-Number(down("up"));
    game.update(dt,{x,y});
    const events=game.consumeEvents();
    for(const event of events){playSound(event.type,event.frequency);if(event.text&&!game.dialogue)report(event.text);}
    if(game.complete && events.some(event=>event.type==="complete"))pendingFinale=true;
    if(pendingFinale&&!game.dialogue){pendingFinale=false;showOverlay("finale");}
    if(mode==="play"&&(x||y||events.length))dirtyProgress=true;
    if(mode==="play"&&t-lastSavedAt>2500)saveAdventure();
  }
  const scene=currentScene();camera=getCamera(scene);
  const view=mode==="edit"?{...editor.view,player:editor.world.start.sceneId===scene.id?{...editor.world.start,dir:"down"}:null}:{entities:game.entities,player:game.player,carriedFlame:game.carriedFlame};
  drawWorld(canvas,scene,{...view,camera,time:t/1000});
  if(mode==="edit")paintTideSelection(canvas,camera,editor.tidePicker,editor.hover);
  if(t-lastInterface>130||sc!==scene){syncInterface();lastInterface=t;}
  requestAnimationFrame(frame);
}
function action(name){
  if(mode==="edit"||!game||overlay.open)return;
  if(name==="map"){showOverlay("map");return;}
  const methods={attack:"attack",dash:"dash",interact:"interact",potion:"usePotion",sword:"attack"};
  if(methods[name]){game[methods[name]]();if(mode==="play")dirtyProgress=true;syncInterface();}
}
function showOverlay(which){
  if(!game)return;
  closeNav();clearInput();const titles={help:"操作指南",journal:"修行手记",bag:"乾坤袋",map:"山河舆图",finale:"护山阵成",cultivation:"修行进境"};
  disposeMapPanel?.();disposeMapPanel=null;overlay.classList.toggle("world-map-modal",which==="map"&&!!displayedWorld().atlas?.cells?.length);
  $("#overlay-title").textContent=titles[which];
  if(which==="help"){
    overlayBody.innerHTML='<div class="key-list">'+[["W A S D / ↑ ↓ ← →","移动 · 编辑时平移视野"],["E","交谈、入室、参悟或推动镇脉石"],["J / 1","向前挥动青锋剑"],["Space","向当前朝向闪避"],["2","服用一枚回春丹"],["M / 3","展开当前区域舆图"],["Esc","关闭窗口或结束对话"]].map(([k,s])=>"<kbd>"+k+"</kbd><span>"+s+"</span>").join("")+"</div>";
  }else if(which==="cultivation"){
    const c=game.cultivation;
    overlayBody.innerHTML='<div class="realm-detail"><canvas data-item="hero"></canvas><div><h3>'+encode(c.stageName)+'</h3><p>青岚宗 · 外门弟子</p></div></div><h3 class="modal-section-title">修为 '+encode(c.xp)+(c.level===1?' / '+encode(c.threshold):'')+'</h3><p class="modal-note">'+(c.level===1?'开启阵眼、参悟灵晶或驱散狐身妖雾都可积累修为。修为足够时，在山门的灵台前按 E 突破。':'经脉已拓宽，气血上限和剑气范围均已提升。')+'</p>';
  }else if(which==="map"){
    overlayBody.replaceChildren();
  }else if(which==="journal"){
    const q=game.quest(),activeWorld=displayedWorld();
    overlayBody.innerHTML='<h3 class="modal-section-title">'+encode(q.title)+'</h3><ul class="step-list">'+q.steps.map(s=>{
      const scene=activeWorld.scenes.find(item=>item.id===s.sceneId||item.name===s.scene);
      const region=scene&&surfaceFor(activeWorld,scene.id);
      const locate=region?'<button class="journal-locate" data-region="'+encode(region.sceneId)+'" title="在舆图追踪">'+icon("pin")+'追踪</button>':"";
      return '<li><span class="step-symbol '+(s.done?'done':'')+'">'+(s.done?icon("check"):"")+'</span>'+encode(s.name)+' <span class="modal-note">· '+encode(s.scene)+'</span>'+locate+'</li>';
    }).join("")+'</ul><h3 class="modal-section-title">游历记录</h3><ul class="log-list">'+[...game.journal].reverse().map(t=>"<li>"+encode(t)+"</li>").join("")+"</ul>";
    if(game.rumors?.length){
      const list=document.createElement("section");list.className="rumor-list";list.innerHTML='<h3 class="modal-section-title">山海传闻</h3>'+game.rumors.map(r=>'<article><div><strong>'+encode(r.title)+'</strong><span class="biome-tag">'+(r.done?'已得信物':encode(r.sceneName))+'</span></div><p>'+encode(r.clue)+'</p><button class="journal-locate" data-region="'+encode(surfaceFor(activeWorld,r.sceneId)?.sceneId||r.sceneId)+'">'+icon("pin")+'在舆图追踪</button></article>').join("");
      overlayBody.querySelector(".step-list").after(list);
    }
    overlayBody.querySelectorAll("[data-region]").forEach(b=>b.onclick=()=>{destination=b.dataset.region;showOverlay("map");});
  }else if(which==="finale"){
    overlayBody.innerHTML='<div class="finale"><canvas data-item="bell"></canvas><h3>山海归元</h3><p>远山、潮汐与地火一齐回应。各地阵眼沿灵脉相连，护山大阵重新运转。</p><ul class="step-list">'+game.quest().steps.map(s=>'<li><span class="step-symbol done">'+icon("check")+'</span>'+encode(s.name)+'</li>').join("")+'</ul><button class="btn primary" id="continue-world">继续游历</button></div>';
    $("#continue-world").onclick=()=>overlay.close();
  }else if(which==="bag"){
    const inventory=[["sword","青锋剑","青岚外门佩剑，可驱散扰乱灵脉的妖灵。"],["potion","回春丹 × "+game.inventory.potion,"服用后调息回元，可从储物匣中补给。"],["map","山河舆图","查看当前地形、建筑和所在位置。"],["bell","已启阵眼 · "+game.bellCount+" / "+game.bellTotal,"已开启的阵眼将记入修行手记。"]];
    overlayBody.innerHTML=inventory.map(([id,title,desc])=>'<div class="bag-item"><canvas data-item="'+id+'"></canvas><div><strong>'+encode(title)+'</strong><p>'+desc+'</p></div>'+(id==="potion"&&mode!=="edit"?'<button class="btn secondary" id="drink">使用</button>':id==="map"?'<button class="btn secondary" id="bag-map">展开</button>':"")+'</div>').join("");
    if(game.relics?.length){
      const section=document.createElement("section");section.innerHTML='<h3 class="modal-section-title">游历信物</h3>'+game.relics.map(name=>'<div class="relic-row">'+icon("compass")+encode(name)+'</div>').join("");overlayBody.append(section);
    }
    $("#drink")?.addEventListener("click",()=>{overlay.close();action("potion");});$("#bag-map").onclick=()=>showOverlay("map");
  }
  if(!overlay.open)overlay.showModal();
  if(which==="map")disposeMapPanel=mountAtlasPanel(overlayBody,{world:displayedWorld(),scene:currentScene(),player:mode==="edit"?null:game.player,camera,visited:game.visited,target:destination,onMark:id=>{destination=id;}});
  drawItems(overlayBody);
}
function localCell(e){const r=canvas.getBoundingClientRect();return {x:Math.floor(camera.x+(e.clientX-r.left)/r.width*camera.cols),y:Math.floor(camera.y+(e.clientY-r.top)/r.height*camera.rows)};}
function bind(){
  fillIcons();const audioButton=$("#audio-btn");
  window.addEventListener("pointerdown",e=>{if(e.pointerType==="touch")document.body.classList.add("touch-active");},{passive:true});
  function audioLabel(){const label=soundOn()?"关闭声音":"开启声音";audioButton.innerHTML=icon(soundOn()?"volume":"volume-off");audioButton.title=label;audioButton.setAttribute("aria-label",label);}
  audioLabel();audioButton.onclick=()=>{toggleSound();audioLabel();};
  $("#help-btn").onclick=()=>showOverlay("help");$("#overlay-close").onclick=()=>overlay.close();
  $("#cultivation-open").onclick=()=>showOverlay("cultivation");
  overlay.addEventListener("close",()=>{disposeMapPanel?.();disposeMapPanel=null;});
  overlay.addEventListener("click",e=>{if(e.target===overlay){const r=overlay.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)overlay.close();}});
  $("#open-nav").onclick=()=>$("#sidebar").classList.add("open");$("#close-nav").onclick=closeNav;$("#nav-scrim").onclick=closeNav;
  document.querySelectorAll("[data-page]").forEach(b=>b.onclick=()=>{const page=b.dataset.page;if(page==="play"||page==="edit")switchMode(page);else showOverlay(page);});
  $("#switch-mode").onclick=()=>switchMode(mode==="edit"?"test":"edit");$("#save-world").onclick=commitWorld;
  for(const id of ["atlas-open","expand-map","minimap-open","travel-guide"])$("#"+id).onclick=()=>showOverlay("map");
  $("#bag-open").onclick=()=>showOverlay("bag");
  $("#fullscreen").onclick=async()=>{try{document.fullscreenElement?await document.exitFullscreen():await $("#game-panel").requestFullscreen();}catch{report("当前浏览器无法展开全屏");}};
  for(const id of ["interaction","dialogue"])$("#"+id).onclick=()=>action("interact");
  document.querySelectorAll("[data-quick]").forEach(b=>b.onclick=()=>action(b.dataset.quick));
  document.querySelectorAll("[data-action]").forEach(b=>b.onclick=()=>action(b.dataset.action));
  document.querySelectorAll("[data-move]").forEach(b=>{
    b.onpointerdown=e=>{b.setPointerCapture(e.pointerId);directions.add(b.dataset.move);};
    b.onlostpointercapture=b.onpointerup=b.onpointercancel=()=>directions.delete(b.dataset.move);
  });
  window.addEventListener("keydown",e=>{
    if(!game||overlay.open||e.ctrlKey||e.metaKey||e.altKey||e.target.closest?.("input,textarea,select,[contenteditable=true]"))return;
    const dir=keyMoves[e.code];
    if(dir){e.preventDefault();if(mode==="edit"){const delta={up:[0,-1],down:[0,1],left:[-1,0],right:[1,0]}[dir];editor.pan(...delta);}else held.add(e.code);return;}
    if(e.code==="Escape"){if(mode==="edit"){editor.tidePicker=null;editor.pickingStart=false;}else if(game.dialogue){while(game.dialogue)game.interact();}closeNav();return;}
    if(e.code==="Space"&&e.target.closest?.("button")&&!stage.contains(e.target))return;
    const name={KeyE:"interact",KeyJ:"attack",Space:"dash",Digit1:"attack",Digit2:"potion",Digit3:"map",KeyM:"map"}[e.code];
    if(name&&!e.repeat&&mode!=="edit"){e.preventDefault();action(name);}
  });
  window.addEventListener("keyup",e=>held.delete(e.code));window.addEventListener("blur",clearInput);
  window.addEventListener("pagehide",()=>{saveAdventure();if(mode==="edit")storeDraft();});
  document.addEventListener("visibilitychange",()=>{if(document.hidden){clearInput();saveAdventure();}});
  canvas.addEventListener("pointerdown",e=>{stage.focus({preventScroll:true});if(mode==="edit"&&camera){canvas.setPointerCapture(e.pointerId);editor.pointer("down",localCell(e),e);}});
  for(const [event,kind] of [["pointermove","move"],["pointerup","up"],["pointercancel","up"],["pointerleave","leave"]])canvas.addEventListener(event,e=>{if(mode==="edit"&&camera)editor.pointer(kind,localCell(e),e);});
  canvas.oncontextmenu=e=>{if(mode==="edit")e.preventDefault();};
}
async function start(){
  bind();
  const builtin=await loadDefaultWorld();
  family="worlds/"+builtin.id;
  let savedWorld,storedDraft;
  try{
    [savedWorld,storedDraft]=await Promise.all([readRecord(family+"/world"),readDraftDocument(family)]);
    fullDraftPending=!storedDraft;
    if(!storedDraft)storedDraft=await readRecord(family+"/draft");
  }catch{storageError();}
  try{world=savedWorld?validateWorld(savedWorld):builtin;}catch(err){world=builtin;report("已打开内置世界 · "+err.message);}
  try{draft=storedDraft?validateDraftWorld(storedDraft):world;}catch{draft=world;report("草稿数据结构损坏，已载入保存的世界。");}
  const progress=storageWorking?await readRecord("game/"+worldSignature(world)):null;
  adventure=game=new Game(world,progress);await artReady;
  drawItems(document);
  $("#boot-state").hidden=true;switchMode("play");requestAnimationFrame(frame);
}
start().catch(err=>{$("#boot-state").hidden=false;$("#boot-state").textContent="世界载入失败 · "+err.message;console.error(err);});

