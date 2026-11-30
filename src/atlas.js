import {mapBitmap} from "./minimap.js";

export const biomeNames={meadow:"山野",forest:"山林",bamboo:"竹海",marsh:"泽地",coast:"海岸",highland:"高岭",snow:"雪域",volcanic:"赤岩",ruin:"古墟"};
const cache=new WeakMap();
export function clearAtlas(world){cache.delete(world);}
function layout(world){
  if(cache.has(world))return cache.get(world);
  const atlas=world.atlas;
  if(!atlas?.cells?.length)return null;
  const scenes=new Map(world.scenes.map(s=>[s.id,s])),cells=new Map(atlas.cells.map(c=>[c.sceneId,c])),byCoord=new Map(atlas.cells.map(c=>[[c.x,c.y].join(),c]));
  const first=scenes.get(atlas.cells[0].sceneId);
  if(!first)return null;
  const scale=Math.min(3,2048/(first.width*atlas.width),1536/(first.height*atlas.height));
  const bitmap=document.createElement("canvas"),tw=Math.max(1,Math.round(first.width*scale)),th=Math.max(1,Math.round(first.height*scale));
  bitmap.width=tw*atlas.width;bitmap.height=th*atlas.height;
  const ctx=bitmap.getContext("2d");ctx.imageSmoothingEnabled=false;ctx.fillStyle="#253832";ctx.fillRect(0,0,bitmap.width,bitmap.height);
  for(const cell of atlas.cells){const sc=scenes.get(cell.sceneId);if(sc)ctx.drawImage(mapBitmap(sc),cell.x*tw,cell.y*th,tw,th);}
  const result={atlas,bitmap,scenes,cells,byCoord};cache.set(world,result);return result;
}
export function surfaceFor(world,sceneId){
  const data=layout(world);if(!data)return null;
  if(data.cells.has(sceneId))return data.cells.get(sceneId);
  for(const cell of data.atlas.cells){
    if(data.scenes.get(cell.sceneId)?.entities.some(e=>e.target?.sceneId===sceneId))return cell;
  }
  return null;
}
export function trail(world,fromId,toId){
  const data=layout(world);if(!data||!toId||!data.cells.has(fromId)||!data.cells.has(toId))return [];
  const seen=new Map([[fromId,null]]),queue=[data.cells.get(fromId)];
  for(let n=0;n<queue.length;n++){
    const c=queue[n];
    if(c.sceneId===toId){const route=[];for(let id=toId;id;id=seen.get(id))route.unshift(data.cells.get(id));return route;}
    for(const [dx,dy] of [[0,-1],[1,0],[0,1],[-1,0]]){
      const next=data.byCoord.get([c.x+dx,c.y+dy].join());if(!next||seen.has(next.sceneId))continue;
      seen.set(next.sceneId,c.sceneId);queue.push(next);
    }
  }
  return [];
}
export function direction(a,b){return b.x>a.x?"东":b.x<a.x?"西":b.y>a.y?"南":"北";}
export function paintAtlas(canvas,world,{sceneId,player,selected,target,visited,mini=false}={}){
  const data=layout(world);if(!data||!canvas.clientWidth||!canvas.clientHeight)return;
  const w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(devicePixelRatio||1,2);
  if(canvas.width!==Math.round(w*dpr))canvas.width=Math.round(w*dpr);
  if(canvas.height!==Math.round(h*dpr))canvas.height=Math.round(h*dpr);
  const ctx=canvas.getContext("2d");ctx.setTransform(dpr,0,0,dpr,0,0);ctx.imageSmoothingEnabled=false;
  ctx.drawImage(data.bitmap,0,0,w,h);const cw=w/data.atlas.width,ch=h/data.atlas.height;
  const here=surfaceFor(world,sceneId);
  for(const cell of data.atlas.cells){
    const x=cell.x*cw,y=cell.y*ch;
    if(cell.sceneId!==here?.sceneId&&!visited?.has?.(cell.sceneId)){ctx.fillStyle=mini?"#12221b36":"#20332524";ctx.fillRect(x,y,cw,ch);}
    ctx.strokeStyle=mini?"#20312840":"#263e3270";ctx.lineWidth=1;ctx.strokeRect(x+.5,y+.5,cw-1,ch-1);
  }
  const route=trail(world,here?.sceneId,target);
  if(route.length>1){ctx.strokeStyle="#fff0b5";ctx.lineWidth=mini?1.2:2;ctx.setLineDash(mini?[2,2]:[5,4]);ctx.beginPath();route.forEach((c,i)=>{const x=(c.x+.5)*cw,y=(c.y+.5)*ch;if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);});ctx.stroke();ctx.setLineDash([]);}
  const chosen=data.cells.get(selected);
  if(chosen&&!mini){ctx.fillStyle="#d3e3b02e";ctx.fillRect(chosen.x*cw,chosen.y*ch,cw,ch);ctx.strokeStyle="#f7db9a";ctx.lineWidth=3;ctx.strokeRect(chosen.x*cw+2,chosen.y*ch+2,cw-4,ch-4);}
  if(here){
    if(mini){ctx.strokeStyle="#e9edc7";ctx.lineWidth=1;ctx.strokeRect(here.x*cw+1,here.y*ch+1,cw-2,ch-2);}
    const sc=data.scenes.get(here.sceneId),px=(here.x+(sceneId===here.sceneId&&player?(player.x+.5)/sc.width:.5))*cw,py=(here.y+(sceneId===here.sceneId&&player?(player.y+.5)/sc.height:.5))*ch;
    ctx.save();ctx.translate(px,py);ctx.rotate(Math.PI/4);ctx.fillStyle="#25312c";ctx.fillRect(-4,-4,8,8);ctx.fillStyle="#fff1ad";ctx.fillRect(-2.5,-2.5,5,5);ctx.restore();
  }
}

