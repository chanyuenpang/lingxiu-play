import { TERRAIN } from "./world.js";

const esc=v=>String(v??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
export function tideInspector(scene,entity,id){
  if(!["sluice","gauge"].includes(entity.kind))return "";
  const channels=scene.tideworks?.channels||[],current=channels.find(c=>c.id===id),gates=scene.entities.filter(e=>e.kind==="sluice");
  const options=channels.map(c=>'<option value="'+esc(c.id)+'" '+(current===c?"selected":"")+'>'+esc(c.name||c.id)+" · "+c.cells.length+" 格</option>").join("");
  const terrain=["sand","stone","path","grass","bridge"].map(t=>'<option value="'+t+'" '+(t===(current?.dryTile||"sand")?"selected":"")+'>'+TERRAIN[t].label+'</option>').join("");
  const states=gates.map(g=>{
    const rule=current?.when?.find(r=>r.id===g.id),value=rule?(rule.open?"open":"closed"):(!current&&g.id===entity.id?"open":"any");
    return '<label>'+esc(g.name||g.id)+'<select data-tide-gate="'+esc(g.id)+'">'+[["any","无关"],["open","开闸"],["closed","闭闸"]].map(([k,label])=>'<option value="'+k+'" '+(value===k?"selected":"")+'>'+label+'</option>').join("")+'</select></label>';
  }).join("");
  return '<fieldset class="tide-tools"><legend>联动潮道</legend><label>潮道<select data-tide-channel><option value="">新建潮道</option>'+options+'</select></label><label>潮道名称<input data-tide-name value="'+esc(current?.name||current?.id||"")+'" placeholder="例如：外池浅滩"></label><label>退水后地面<select data-tide-terrain>'+terrain+'</select></label>'+states+'<div class="tide-buttons"><button data-tide-action="pick">两点圈选水域</button>'+(current?'<button data-tide-action="update">更新条件</button><button data-tide-action="remove">移除潮道</button>':'')+'</div><small>在图上点击矩形的两个对角，只选水格。</small></fieldset>';
}
export function readTideConfig(root){
  const when=[...root.querySelectorAll("[data-tide-gate]")].filter(s=>s.value!=="any").map(s=>({id:s.dataset.tideGate,open:s.value==="open"}));
  const name=root.querySelector("[data-tide-name]").value.trim();
  if(!name||!when.length)throw Error("请填写潮道名称，并选择至少一只闸的开闭条件。");
  return {id:root.querySelector("[data-tide-channel]").value||name,name,dryTile:root.querySelector("[data-tide-terrain]").value,when};
}
export function waterRectangle(scene,a,b){
  const cells=[];
  for(let y=Math.min(a.y,b.y);y<=Math.max(a.y,b.y);y++){
    for(let x=Math.min(a.x,b.x);x<=Math.max(a.x,b.x);x++)if(scene.tiles[y]?.[x]==="water")cells.push([x,y]);
  }
  return cells;
}
export function reviseTideChannels(scene,previous,config){
  const remaining=(scene.tideworks?.channels||[]).filter(c=>c.id!==previous);
  if(config){
    if(!config.cells.length)throw Error("所选范围没有水格。");
    if(remaining.some(c=>c.id===config.id))throw Error("已有同名潮道。");
    const occupied=new Set(remaining.flatMap(c=>c.cells.map(p=>p.join(","))));
    if(config.cells.some(p=>occupied.has(p.join(","))))throw Error("所选水格已属于另一条潮道。");
    remaining.push(config);
  }
  return remaining.length?{...scene.tideworks,channels:remaining}:undefined;
}
export function paintTideSelection(canvas,camera,picker,hover){
  if(!picker?.first||!hover)return;
  const c=canvas.getContext("2d"),sx=canvas.width/camera.cols,sy=canvas.height/camera.rows;
  const x=(Math.min(picker.first.x,hover.x)-camera.x)*sx,y=(Math.min(picker.first.y,hover.y)-camera.y)*sy;
  const w=(Math.abs(picker.first.x-hover.x)+1)*sx,h=(Math.abs(picker.first.y-hover.y)+1)*sy;
  c.save();c.setTransform(1,0,0,1,0,0);c.fillStyle="#92ece036";c.fillRect(x,y,w,h);c.strokeStyle="#c7fae1";c.lineWidth=2;c.strokeRect(x+1,y+1,w-2,h-2);c.restore();
}

