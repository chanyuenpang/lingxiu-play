import { biomeNames, direction, paintAtlas, surfaceFor, trail } from "./atlas.js";
import { drawMap } from "./minimap.js";
import { icon } from "./icons.js";

function node(tag,className,text){
  const el=document.createElement(tag);if(className)el.className=className;if(text!=null)el.textContent=text;return el;
}
function button(text,className,click){
  const b=node("button",className,text);b.type="button";b.onclick=click;return b;
}
export function mountAtlasPanel(root,{world,scene,player,camera,visited,target,onMark}){
  const cells=world.atlas?.cells||[],here=surfaceFor(world,scene.id),hasAtlas=cells.length>0;
  let layer=hasAtlas?"world":"local",selected=target&&cells.some(c=>c.sceneId===target)?target:(here?.sceneId||cells[0]?.sceneId);
  let observer;
  function render(){
    observer?.disconnect();root.replaceChildren();
    const toolbar=node("div","atlas-tools"),tabs=node("div","atlas-tabs");
    if(hasAtlas){
      for(const [id,label] of [["world","山海全图"],["local","当前区域"]]){
        const tab=button(label,layer===id?"selected":"",()=>{layer=id;render();});tab.setAttribute("aria-pressed",String(layer===id));tabs.append(tab);
      }
      toolbar.append(tabs,node("span","atlas-count","已游历 "+cells.filter(c=>visited?.has(c.sceneId)).length+" / "+cells.length+" 处"));
      root.append(toolbar);
    }
    if(layer==="local"){
      const canvas=node("canvas","large-map");canvas.setAttribute("aria-label",scene.name+"区域地图");root.append(canvas);
      const legend=node("div","map-legend");for(const [color,name] of [["#fff3ae","当前位置"],["#e8c674","阵眼"],["#ad7659","建筑"],["#8ed6c6","灵晶"]]){
        const entry=node("span",null,name),dot=node("i");dot.style.background=color;entry.prepend(dot);legend.append(entry);
      }
      root.append(legend);const paint=()=>drawMap(canvas,scene,player,camera);paint();
      observer=new ResizeObserver(paint);observer.observe(canvas);return;
    }
    const field=node("div","atlas-field");const canvas=node("canvas","atlas-canvas");
    const activeScene=world.scenes.find(s=>s.id===selected),cell=cells.find(c=>c.sceneId===selected);
    const reference=world.scenes.find(s=>s.id===cells[0].sceneId);
    field.style.aspectRatio=(world.atlas.width*(reference?.width||42))+"/"+(world.atlas.height*(reference?.height||26));
    field.append(canvas);root.append(field);
    for(const region of cells){
      const sc=world.scenes.find(s=>s.id===region.sceneId);if(!sc)continue;
      const tile=button("", "map-zone"+(region.sceneId===selected?" chosen":""),()=>{selected=region.sceneId;render();});
      tile.style.left=region.x/world.atlas.width*100+"%";tile.style.top=region.y/world.atlas.height*100+"%";
      tile.style.width=100/world.atlas.width+"%";tile.style.height=100/world.atlas.height+"%";tile.setAttribute("aria-label",sc.name+"，"+(biomeNames[region.biome]||"山野"));tile.setAttribute("aria-pressed",String(region.sceneId===selected));
      const place=node("span","zone-label",sc.name);
      if(region.sceneId===here?.sceneId||region.sceneId===target){const dot=node("i",region.sceneId===target?"target-mark":"here-mark");place.prepend(dot);}
      tile.append(place);field.append(tile);
    }
    const draw=()=>paintAtlas(canvas,world,{sceneId:scene.id,player,selected,target,visited});draw();observer=new ResizeObserver(draw);observer.observe(canvas);
    if(!activeScene||!cell)return;
    const detail=node("div","atlas-detail"),copy=node("div","destination-copy"),heading=node("div","destination-heading");
    heading.append(node("h3",null,activeScene.name),node("span","biome-tag",biomeNames[cell.biome]||"山野"));
    if(visited?.has(cell.sceneId))heading.append(node("span","visited-tag","已游历"));
    copy.append(heading);
    const landmarks=activeScene.entities.filter(e=>e.name&&["shrine","house","cottage","bell","crystal","monument"].includes(e.kind)).slice(0,3).map(e=>e.name);
    if(activeScene.summary||landmarks.length)copy.append(node("p",null,activeScene.summary||landmarks.join(" · ")));
    detail.append(copy);
    if(cell.sceneId!==here?.sceneId||target){
      const marked=target===cell.sceneId;
      const mark=button(marked?"取消标记":"标为目的地","btn "+(marked?"secondary":"primary"),()=>{target=marked?null:cell.sceneId;onMark(target);render();});
      detail.append(mark);
    }
    root.append(detail);
    const route=trail(world,here?.sceneId,selected);
    if(route.length>1){root.append(node("p","route-detail","从当前位置向"+direction(route[0],route[1])+"出境，沿途经过 "+(route.length-1)+" 处地界。"));}
  }
  render();return ()=>observer?.disconnect();
}

