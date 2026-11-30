import { ART_SCALE, atlas, landscapeFrame, paintSprite, spriteFrame } from "./art.js";
import { landscapes } from "../assets/landscapes.js";

const TILE = 16;
const CHUNK = 12;
const TERRAIN_NAMES = ["grass", "meadow", "path", "water", "bridge", "stone", "floor", "wall", "sand"];
const [GRASS, MEADOW, PATH, WATER, BRIDGE, STONE, FLOOR, WALL, SAND] = TERRAIN_NAMES.map((_, i) => i);
const ids = Object.fromEntries(TERRAIN_NAMES.map((s, i) => [s, i]));
const terrainCaches = new Map();
const buffers = new WeakMap();
const silhouettes = new Map();

const RGB = {
  grass: ["#6a8453", "#7a925a", "#869c61", "#92a768", "#a0ae73"],
  meadow: ["#788655", "#87965c", "#96a263", "#a4ab6b", "#acb475"],
  path: ["#9e8261", "#ac906a", "#b79b74", "#bfa67e", "#c9b28a"],
  sand: ["#d3bb84", "#d9c18b", "#e2c992", "#e7d099", "#ecd69e"],
  water: ["#337f84", "#3c8a8d", "#469695", "#50a099", "#60ac9e"],
  wall: ["#49564f", "#59655c", "#66725f", "#76816b", "#899079"],
  stone: ["#88927b", "#939c84", "#9da68d", "#a6ad95", "#adb39b"],
  floor: ["#ad845c", "#b18a61", "#bc9369", "#c39a6c", "#caa472"],
  foam: "#c4dec2", edge: "#90c4aa", shore: "#617f58", bank: "#9a855d",
  bankLight: "#b7aa73", darkMoss: "#729557", moss: "#8baf63", sprig: "#709652", tip: "#bbca81",
};
const rgb = hex => parseInt(hex.slice(1), 16);
const PALETTE = TERRAIN_NAMES.map(name => (RGB[name] ?? RGB.water).map(rgb));
const SHORE = Object.fromEntries(["foam","edge","shore","bank","bankLight","darkMoss","moss"].map(k=>[k,rgb(RGB[k])]));
const regionColors = {};
function midpoint(a,b){
  const shift=n=>Math.round((((a>>n)&255)+((b>>n)&255))*.5)<<n;
  return shift(16)|shift(8)|shift(0);
}
for(const [biome,spec] of Object.entries(landscapes)){
  const colors=PALETTE.map((fallback,i)=>{
    const stops=spec[TERRAIN_NAMES[i]];
    if(!stops) return fallback;
    const [a,b,c]=stops.map(rgb);return [a,midpoint(a,b),b,midpoint(b,c),c];
  });
  const [shore,bank,bankLight,edge,foam]=spec.shore.map(rgb);
  regionColors[biome]={colors,rim:{shore,bank,bankLight,edge,foam,darkMoss:rgb(spec.marks[0]),moss:rgb(spec.marks[1])}};
}

function hash(x, y, seed=0) {
  let h = Math.imul(x + seed * 43, 0x1f1f1f1f) ^ Math.imul(y + seed * 13, 0x5373a31d);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  return (h ^ (h >>> 12)) >>> 0;
}

// Sample a seamless microtexture at three different scales. Clusters of
// correlated marks give soil and turf structure at the final 32px tile size.
const GRAIN_SIZE=256,grain=new Float32Array(GRAIN_SIZE*GRAIN_SIZE);
for(let y=0;y<GRAIN_SIZE;y++)for(let x=0;x<GRAIN_SIZE;x++){
  const a=(hash(x,y,61)&255)/255-.5,b=(hash(x>>1,y>>1,147)&255)/255-.5;
  const c=(hash(x>>2,y>>2,93)&255)/255-.5;
  grain[y*256+x]=a*.52+b*.71+c*.74;
}
const grainAt=(x,y)=>grain[((y&255)<<8)+(x&255)];

function roadTracks(scene,tx,ty){
  let a=0,b=0,c=0,d=0;
  const road=(x,y)=>x>=0&&y>=0&&x<scene.width&&y<scene.height&&cell(scene,x,y)===PATH;
  while(a<7&&road(tx-a-1,ty))a++;
  while(b<7&&road(tx+b+1,ty))b++;
  while(c<7&&road(tx,ty-c-1))c++;
  while(d<7&&road(tx,ty+d+1))d++;
  const horiz=a+b>c+d,short=horiz?c+d:a+b;
  if(short>5||Math.abs(a+b-c-d)<2)return null;
  return {horiz,center:horiz?(ty+.5+(d-c)*.5)*TILE:(tx+.5+(b-a)*.5)*TILE};
}
function cell(scene,x,y) {
  const row = scene.tiles[Math.max(0, Math.min(scene.height-1,y))];
  return ids[row[Math.max(0, Math.min(scene.width-1,x))]] ?? GRASS;
}
function chunkSignature(scene, x, y) {
  const rows = [];
  const left = Math.max(0,x-2), right = x+CHUNK+2;
  for (let k=Math.max(0,y-2); k<Math.min(scene.height,y+CHUNK+2); k++) {
    rows.push(scene.tiles[k].slice(left,right).join("|"));
  }
  return rows.join("/");
}
function surfaceAt(scene, px, py, wiggleX, wiggleY) {
  // Interpolate the four tile centers for rounded outside and inside corners.
  // Keep built surfaces on the tile grid so they can connect precisely.
  const exact = cell(scene,Math.floor(px/TILE),Math.floor(py/TILE));
  if (exact === STONE || exact === FLOOR || exact === WALL) return exact;
  const u=(px+wiggleX)/TILE-.5, v=(py+wiggleY)/TILE-.5;
  const x=Math.floor(u), y=Math.floor(v), fx=u-x, fy=v-y;
  const a=cell(scene,x,y), b=cell(scene,x+1,y), c=cell(scene,x,y+1), d=cell(scene,x+1,y+1);
  if (a===b && a===c && a===d) return a === BRIDGE ? WATER : a;
  const w1=(1-fx)*(1-fy), w2=fx*(1-fy), w3=(1-fx)*fy, w4=fx*fy;
  const score=k=>(a===k?w1:0)+(b===k?w2:0)+(c===k?w3:0)+(d===k?w4:0);
  let best=a, n=score(a);
  for(const k of [b,c,d]) {
    if(k===best)continue;
    const value=score(k);
    if(value>n){best=k;n=value;}
  }
  return best===BRIDGE?WATER:best;
}
function colorIndex(px,py,kind) {
  const wide=Math.sin(px*.031+py*.016)+Math.sin(py*.047-px*.012);
  const fine=Math.sin(px*.087+Math.sin(py*.11)*1.55)+Math.sin(py*.066+px*.039);
  let value=wide*.65+fine*.35;
  if(kind===WATER)value=Math.sin(py*.12+Math.sin(px*.035)*1.5)+Math.sin(py*.031+px*.026)*.7;
  return value < -1.22 ? 0 : value<-.41?1:value<.58?2:value<1.24?3:4;
}
function px(ctx,color,x,y,w=1,h=1) {
  ctx.fillStyle=color;ctx.fillRect(x,y,w,h);
}
function litter(ctx,scene,cx,cy,tx,ty,kind,biome){
  const region=landscapes[biome],x=tx*TILE,y=ty*TILE;
  const random=n=>(hash(cx,cy,n)>>>8)/16777216;
  if(kind===STONE||kind===WALL||kind===FLOOR||kind===WATER||kind===BRIDGE)return;
  const natural=kind===GRASS||kind===MEADOW;
  if(!natural&&kind!==PATH&&kind!==SAND)return;
  const grassland=["meadow","forest","ruin","bamboo","highland","marsh",undefined].includes(biome);
  if(natural&&grassland){
    const lushness=.5+.5*Math.sin(cx*.71+cy*.38+Math.sin(cy*.52));
    const count=Math.floor(3+lushness*7+(kind===MEADOW?3:0));
    const deep=region?.marks[0]??"#667e4b",sun=region?.marks[1]??"#a1ad6c";
    for(let j=0;j<count;j++){
      const xx=x+1+random(111+j)*14, yy=y+2+random(134+j)*13;
      const xx0=Math.floor(xx*2)/2,yy0=Math.floor(yy*2)/2;
      px(ctx,deep,xx0-.5,yy0,1.5,.5);px(ctx,deep,xx0,yy0-.5,.5,.5);
      if(j%3===0){
        px(ctx,deep,xx0-1,yy0-1,.5,1);px(ctx,sun,xx0+.5,yy0-1,.5,1);
        px(ctx,sun,xx0+1,yy0-1.5,1,.5);
      }
    }
    if(lushness>.68&&random(48)>.4){
      const xx=x+2+Math.floor(random(87)*9),yy=y+3+Math.floor(random(88)*9);
      px(ctx,"#786f4f",xx,yy,1.5,.5);px(ctx,"#a29661",xx+1,yy-.5,1.5,.5);
      px(ctx,"#929965",xx-2,yy+1,1,.5);
    }
  }
  if(kind===PATH){
    const near=cell(scene,cx,cy-1)!==PATH||cell(scene,cx,cy+1)!==PATH||
      cell(scene,cx-1,cy)!==PATH||cell(scene,cx+1,cy)!==PATH;
    const soil=region?.marks[0]??"#8c795c",light=region?.marks[1]??"#c1ab83";
    for(let k=0;k<(near?11:5);k++){
      const xx=x+Math.floor(random(191+k)*30)/2,yy=y+Math.floor(random(221+k)*30)/2;
      const w=.5+random(241+k)*1.5;
      px(ctx,soil,xx,yy,w,.5);
      if(k%2===0)px(ctx,light,xx,yy-.5,w-.25,.5);
      if(near&&k%5===0)px(ctx,soil,xx-1,yy+1,.75,.5);
    }
  }
}
function regionMarks(ctx,biome,kind,wx,wy,x,y,seed){
  const profile=landscapes[biome];
  if(!profile||!(kind===GRASS||kind===MEADOW||kind===SAND))return false;
  const [shade,light,accent]=profile.marks;
  const xx=x+3+seed%9,yy=y+3+(seed>>>6)%9;
  if(biome==="snow"){
    if(seed%3===0){
      px(ctx,shade,xx,yy,3);px(ctx,light,xx+2,yy-1,5);px(ctx,light,xx+6,yy-2,2);
      if(seed%2===0)px(ctx,accent,xx+3,yy-2,2);
    }else if(seed%13===1){
      for(let k=0;k<3;k++){px(ctx,"#a5babd",xx+k*2,yy-k*2,2);px(ctx,"#e0e6db",xx+k*2,yy-k*2+1,2);}
    }
  }else if(biome==="volcanic"){
    if(seed%4===0){
      ctx.strokeStyle=shade;ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(xx-4,yy+3);
      ctx.lineTo(xx-1,yy+1);ctx.lineTo(xx+1,yy+1);ctx.lineTo(xx+4,yy-2);ctx.stroke();
      if(seed%3===0){px(ctx,light,xx-1,yy+1,2);px(ctx,accent,xx+1,yy);}
    }else if(seed%7===0){px(ctx,shade,xx-1,yy,5,2);px(ctx,"#928074",xx,yy-1,3);}
  }else if(biome==="coast"){
    if(seed%2===0){px(ctx,shade,xx-2,yy,2);px(ctx,light,xx,yy-1,5);px(ctx,light,xx+5,yy-2,2);}
    if(seed%13===0){
      px(ctx,"#b99582",xx,yy+2,4);px(ctx,accent,xx-1,yy+1,6);
      px(ctx,"#f1debc",xx,yy,4);px(ctx,"#c4ad94",xx+2,yy+1);
    }else if(seed%11===0){px(ctx,"#90a06f",xx,yy-2,1,3);px(ctx,"#a8b079",xx-1,yy-1,3);}
  }else if(biome==="marsh"){
    if(seed%3===0){
      px(ctx,"#78916f",xx-3,yy,8,2);px(ctx,"#809976",xx-4,yy+1,7,2);
      px(ctx,"#a0af88",xx-1,yy,3);
    }
    if(seed%3!==0||kind===MEADOW){
      px(ctx,shade,xx,yy-2,1,5);px(ctx,shade,xx-1,yy-4,1,3);
      px(ctx,shade,xx+2,yy,1,3);px(ctx,light,xx+3,yy-2,1,3);
      if(seed%5===0){px(ctx,accent,xx-2,yy-5,2,2);}
    }
  }else if(biome==="bamboo"){
    if(seed%3!==0){
      px(ctx,shade,xx-1,yy,3);px(ctx,light,xx+1,yy-1,3);
      if(seed%2===0){px(ctx,light,xx-3,yy+2,2);px(ctx,"#7e956b",xx+3,yy+1,2);}
    }else if(seed%7===0){
      px(ctx,shade,xx-1,yy-2,3,4);px(ctx,light,xx,yy-4,1,4);px(ctx,accent,xx-1,yy+1,3);
    }
  }else if(biome==="ruin"){
    if(seed%4===0){
      px(ctx,"#8a9a85",xx-3,yy,7,3);px(ctx,light,xx-2,yy-1,5);
      px(ctx,shade,xx+1,yy,1,2);px(ctx,"#93a381",xx-3,yy+1,2);
    }else if(seed%3===1){px(ctx,shade,xx,yy,2);px(ctx,light,xx+2,yy-1,2);}
  }else if(biome==="highland"){
    if(seed%3!==0){px(ctx,shade,xx-2,yy,6,2);px(ctx,light,xx-1,yy-1,4);
      if(seed%3===1)px(ctx,"#83958a",xx+2,yy+3,3);}
  }else if(biome==="forest"){
    if(seed%3!==0){
      px(ctx,shade,xx,yy-3,1,5);
      for(let k=0;k<3;k++){px(ctx,light,xx-2+k%2,yy-3+k*2,2);px(ctx,"#7ca170",xx+1,yy-4+k*2,2);}
      if(kind===MEADOW&&seed%7===0){px(ctx,accent,xx+3,yy,2);}
    }
  }
  return true;
}
function details(ctx,kind,wx,wy,x,y,biome) {
  const seed=hash(wx,wy,4);
  if(regionMarks(ctx,biome,kind,wx,wy,x,y,seed))return;
  const rand=n=>hash(wx,wy,n)%1000/1000;
  const xi=x+2+seed%11, yi=y+3+((seed>>>6)%10);
  if(kind===GRASS||kind===MEADOW) {
    if(seed%5!==0 || kind===MEADOW) {
      const col=seed%7===0?"#739955":"#80a35c";
      px(ctx,col,xi,yi,2);px(ctx,col,xi-1,yi-1);px(ctx,col,xi+2,yi-2);
      if(seed%2===0){px(ctx,col,xi+3,yi-3);px(ctx,"#a8c175",xi,yi-1);}
      if(rand(5)>.37){px(ctx,"#abbe72",xi-4,yi+2,2);px(ctx,"#7fa25a",xi-3,yi+3);}
    }
    if(kind===MEADOW || seed%21===1){
      const count=kind===MEADOW?2+seed%3:1;
      for(let k=0;k<count;k++){
        const xx=x+3+Math.floor(rand(6+k*5)*10), yy=y+3+Math.floor(rand(7+k*5)*10);
        const colors=["#efe0a5","#dca3a6","#f3d691","#e6b39b"];
        px(ctx,"#789553",xx,yy+1,1,2);
        px(ctx,colors[(seed+k)%4],xx-1,yy,3);px(ctx,colors[(seed+k)%4],xx,yy-1);
        px(ctx,"#e8c771",xx,yy);
      }
    }
  } else if(kind===PATH || kind===SAND) {
    if(seed%2===0){
      const color=landscapes[biome]?.marks[0]??(kind===PATH?"#a28a68":"#c1ac7a");
      px(ctx,color,xi,yi,2);px(ctx,landscapes[biome]?.marks[1]??(kind===PATH?"#d3bc8f":"#efdaa5"),xi-1,yi-1,2);
      if(seed%4===0) px(ctx,color,xi+3,yi-2);
    }
    if(kind===PATH && seed%11===0){
      for(let n=0;n<3;n++){
        const xx=x+3+Math.floor(rand(16+n)*8), yy=y+2+Math.floor(rand(20+n)*8);
        px(ctx,landscapes[biome]?.marks[0]??"#a28d6b",xx-2,yy,4,1.5);
        px(ctx,landscapes[biome]?.marks[1]??"#b5a07f",xx-2,yy,4,.75);
        px(ctx,landscapes[biome]?.marks[1]??"#d3be95",xx-1,yy-.75,2.5,.75);
      }
    }
  } else if(kind===FLOOR) {
    for(let k=0;k<2;k++){
      const yy=y+8*k, seam=(wy*2+k)%3;
      px(ctx,"#9b7857",x,yy,16);
      px(ctx,"#d3ad7e",x,yy+1,16);
      if(wx%3===seam){px(ctx,"#977858",x+8,yy+1,1,7);px(ctx,"#9b7959",x+10,yy+3);}
      px(ctx,"#b68d62",x+seed%5,yy+4,6+seed%4);
    }
  } else if(kind===STONE||kind===WALL){
    const dark=kind===WALL?"#4a5b52":biome==="volcanic"?"#594e4d":biome==="snow"?"#93a6aa":"#7a8a76";
    const hi=kind===WALL?"#919a81":biome==="volcanic"?"#8a7669":biome==="snow"?"#c8d2cd":"#b1b69e";
    if(kind===STONE&&["snow","volcanic","highland"].includes(biome)){
      // Broken natural slabs. Short, offset joints avoid drawing a square grid
      // across an entire plateau, particularly around snow and lava outcrops.
      const xx=x+2+seed%5,yy=y+3+(seed>>>4)%5;
      ctx.strokeStyle=dark;ctx.lineWidth=.55;ctx.beginPath();ctx.moveTo(xx-2,yy+2);
      ctx.lineTo(xx+1,yy);ctx.lineTo(xx+4,yy+1);ctx.lineTo(xx+7,yy-1);ctx.stroke();
      px(ctx,hi,xx,yy+.5,2,.5);
      if(seed%3===0){
        ctx.beginPath();ctx.moveTo(xx+4,yy+1);ctx.lineTo(xx+4,yy+3);ctx.lineTo(xx+6,yy+5);ctx.stroke();
      }
      return;
    }
    for(let k=0;k<2;k++){
      const yy=y+8*k, off=(k+wy)%2?8:0;
      px(ctx,dark,x,yy,16);px(ctx,dark,x+off,yy,1,8);
      px(ctx,hi,x+off+1,yy+1,5);px(ctx,hi,x+off+1,yy+2);
    }
    px(ctx,dark,x+3+seed%9,y+3+seed%3,2);
  }
}
function bridgeTile(ctx,scene,tx,ty,x,y) {
  const above=cell(scene,tx,ty-1)!==BRIDGE, below=cell(scene,tx,ty+1)!==BRIDGE;
  const sideWater = cell(scene,tx+1,ty)===WATER || cell(scene,tx-1,ty)===WATER;
  const vertical=sideWater && (cell(scene,tx,ty+1)===BRIDGE || cell(scene,tx,ty-1)===BRIDGE)
    && cell(scene,tx+1,ty)!==BRIDGE && cell(scene,tx-1,ty)!==BRIDGE;
  ctx.save();ctx.translate(x,y);
  if(vertical){ctx.translate(TILE,0);ctx.rotate(Math.PI/2);}
  for(let i=0;i<4;i++){
    const seed=hash(tx,ty,i);
    px(ctx,"#665141",i*4,0,4,16);px(ctx,["#a47e56","#ad875d","#b69166"][seed%3],i*4,0,3.5,16);
    px(ctx,"#c3a071",i*4,1,.5,13);px(ctx,"#907350",i*4+1,(seed%7)+3,.5,4);
    const knot=3+(seed>>>4)%9;
    px(ctx,"#937252",i*4+1.5,knot,.5,2);
    if(seed%3===1){px(ctx,"#80644b",i*4+2,knot+1,.5,2);px(ctx,"#c09b70",i*4+2,knot-.5,.5,1);}
    if(seed%4===0)px(ctx,"#c2a67a",i*4+2.5,knot+3,.5,3.5);
    for(const rivet of [1,14]){px(ctx,"#655542",i*4+1.5,rivet,1,.5);px(ctx,"#c0a279",i*4+1.5,rivet-.5,.5,.5);}
  }
  const edgeTop=vertical?cell(scene,tx+1,ty)!==BRIDGE:above;
  const edgeBottom=vertical?cell(scene,tx-1,ty)!==BRIDGE:below;
  for(const pos of [edgeTop?1:-1,edgeBottom?14:-1]){
    if(pos<0)continue;
    px(ctx,"#785e46",0,pos,16,2);px(ctx,"#d0aa72",0,pos-1,16);
    if((vertical?ty:tx)%2===0){px(ctx,"#6e533e",7,pos-3,4,5);px(ctx,"#dfba80",7,pos-3,3,2);}
  }
  ctx.restore();
}

// Only authored tidal cells get a freshly uncovered bed. Ordinary stone and
// sand remain independent paintable terrain in this region and elsewhere.
const wetBedColors=[0x7c9385,0x8da092,0x9aa995,0xa6b09a,0xb0b69e];
const wetSandColors=[0x9d9a7d,0xa7a488,0xb2ae91,0xbcb89c,0xc7c1a3];
function exposedChannel(scene,tx,ty,width,height){
  const cells=new Uint8Array(CHUNK*CHUNK);
  for(const channel of scene.tideworks?.channels??[]){
    for(const [wx,wy] of channel.cells){
      const x=wx-tx,y=wy-ty;
      if(x<0||y<0||x>=width||y>=height)continue;
      const kind=cell(scene,wx,wy);
      if(kind===STONE||kind===SAND)cells[x+y*CHUNK]=1;
    }
  }
  return cells;
}
function ebbMarks(ctx,x,y,wx,wy,kind){
  const seed=hash(wx,wy,173),xx=x+2+seed%3,yy=y+4+(seed>>>5)%4;
  px(ctx,"#8baba0",x+2,y+12,5,.75);px(ctx,"#b6c9b0",x+4,y+11.5,4,.5);
  px(ctx,"#adc4af",x+10,y+2,3.5,.5);
  if(kind===SAND){
    px(ctx,"#999a80",xx,yy,4,.75);px(ctx,"#cccaac",xx+1,yy-.5,3,.5);
    if(seed%3===0){
      px(ctx,"#a28c79",xx+5,yy+2,2,.75);px(ctx,"#d7c4a1",xx+4.5,yy+1,3,1);
      px(ctx,"#e8d8ad",xx+5.5,yy+.5,1,.5);
    }
    return;
  }
  const width=.84+(seed%5)*.05,height=.86+((seed>>>6)%4)*.05;
  ctx.save();ctx.translate(x+7.5+(seed%3)*.5,y+7.5+((seed>>>7)%3)*.5);ctx.scale(width,height);
  if(seed%2===0)ctx.scale(-1,1);
  const offset=(seed%3)-1;
  const path=points=>{
    ctx.beginPath();ctx.moveTo(...points[0]);
    for(const [xx,yy] of points.slice(1))ctx.lineTo(xx,yy);
    ctx.closePath();ctx.fill();
  };
  ctx.fillStyle="#728c80";
  path([[-7,2],[-5,-3],[0,-5],[5,-3],[7,1],[5,5],[-2,6]]);
  ctx.fillStyle="#889f90";
  path([[-6,0],[-3,-3],[1,-4],[5,-2],[6,1],[2,3],[-3,3]]);
  ctx.fillStyle="#a6b49c";
  path([[-6,0],[-3,-3],[1,-4],[4,-2],[1,0],[-3,1]]);
  px(ctx,"#c5c7a9",-3,-3.5,3,.5);px(ctx,"#6e897c",offset,0,3,.6);
  px(ctx,"#c4d0b4",2,4.5,3.5,.5);ctx.restore();
}
function createGroundChunk(scene,cx,cy){
  const tx=cx*CHUNK,ty=cy*CHUNK;
  const w=Math.min(CHUNK,scene.width-tx)*TILE,h=Math.min(CHUNK,scene.height-ty)*TILE;
  const layer=document.createElement("canvas");layer.width=w*ART_SCALE;layer.height=h*ART_SCALE;
  const ctx=layer.getContext("2d"),img=ctx.createImageData(layer.width,layer.height),data=img.data;
  const biome=scene.biome ?? (scene.theme==="ruin"?"ruin":"meadow");
  const {colors=PALETTE,rim=SHORE}=regionColors[biome]??{};
  const pad=5,pitch=w+pad*2, grid=new Uint8Array(pitch*(h+pad*2));
  const tracks=new Map();
  const ebb=exposedChannel(scene,tx,ty,w/TILE,h/TILE);
  for(let y=0;y<h/TILE;y++)for(let x=0;x<w/TILE;x++){
    if(cell(scene,tx+x,ty+y)===PATH)tracks.set(x+y*CHUNK,roadTracks(scene,tx+x,ty+y));
  }
  for(let j=-pad;j<h+pad;j++){
    const wy=ty*TILE+j;
    for(let i=-pad;i<w+pad;i++){
      const wx=tx*TILE+i;
      const dx=Math.sin(wy*.17+wx*.013)*1.45+Math.sin(wy*.55)*.5;
      const dy=Math.sin(wx*.20+wy*.018)*1.45+Math.sin(wx*.47)*.5;
      grid[(j+pad)*pitch+i+pad]=surfaceAt(scene,wx,wy,dx,dy);
    }
  }
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const p=(j+pad)*pitch+i+pad;
    const kind=grid[p],wx=tx*TILE+i,wy=ty*TILE+j;
    const isEbb=ebb[(i>>4)+(j>>4)*CHUNK]===1&&(kind===STONE||kind===SAND);
    const steps=isEbb?(kind===SAND?wetSandColors:wetBedColors):colors[kind];
    let color=steps[colorIndex(wx,wy,kind)];
    if(kind===WATER){
      // A cutaway bank on the north side gives the stream a little depth.
      if(grid[p-pitch]!==WATER) color=rim.shore;
      else if(grid[p-pitch*2]!==WATER) color=rim.bank;
      else if(grid[p-pitch*3]!==WATER) color=rim.bankLight;
      else if(grid[p-pitch*4]!==WATER) color=rim.foam;
      else if(grid[p+pitch]!==WATER || grid[p+1]!==WATER || grid[p-1]!==WATER) color=rim.foam;
      else if(grid[p+pitch*3]!==WATER || grid[p+3]!==WATER || grid[p-3]!==WATER) color=rim.edge;
      else if((wy%TILE)<4&&cell(scene,Math.floor(wx/TILE),Math.floor(wy/TILE)-1)===BRIDGE){
        const depth=1-(wy%TILE)/4;
        color=(Math.round((color>>16)*(1-depth*.19))<<16)|
          (Math.round(((color>>8)&255)*(1-depth*.17))<<8)|Math.round((color&255)*(1-depth*.14));
      }
    }else if(kind===PATH||kind===SAND){
      const plant=k=>k===GRASS||k===MEADOW;
      const density=grainAt(wx,wy);
      const close=plant(grid[p-pitch])||plant(grid[p+pitch])||plant(grid[p-1])||plant(grid[p+1]);
      const border=plant(grid[p-3*pitch])||plant(grid[p+3*pitch])||plant(grid[p-3])||plant(grid[p+3]);
      if(close&&density>.03)color=rim.darkMoss;
      else if(border&&density>.29)color=colors[GRASS][1];
      else if(border&&density>-.12)color=rim.bankLight;
    }
    const red=color>>16,green=(color>>8)&255,blue=color&255;
    const isPlant=kind===GRASS||kind===MEADOW, isRoad=kind===PATH;
    const amplitude=kind===WATER?2:isPlant?17:isRoad?16:10;
    let track=0;
    if(isRoad){
      const info=tracks.get((i>>4)+(j>>4)*CHUNK);
      if(info){
        const along=info.horiz?wx:wy,cross=info.horiz?wy:wx;
        const shift=Math.sin(along*.055)*1.7+Math.sin(along*.119+.7)*.8;
        const delta=Math.abs(Math.abs(cross-info.center+shift)-4.9);
        if(delta<1.35)track=-(1-delta/1.35)*(13+8*Math.sin(along*.11));
        else if(delta<2.2)track=3;
      }
    }
    for(let sy=0;sy<2;sy++)for(let sx=0;sx<2;sx++){
      const hiX=wx*2+sx,hiY=wy*2+sy,field=grainAt(hiX,hiY);
      const relief=field*amplitude+track;
      const offset=((j*2+sy)*layer.width+i*2+sx)*4;
      data[offset]=red+relief;data[offset+1]=green+relief*.91;data[offset+2]=blue+relief*.72;data[offset+3]=255;
    }
  }
  ctx.putImageData(img,0,0);
  ctx.scale(ART_SCALE,ART_SCALE);
  for(let y=0;y<h/TILE;y++)for(let x=0;x<w/TILE;x++){
    const kind=cell(scene,tx+x,ty+y);
    if(ebb[x+y*CHUNK])ebbMarks(ctx,x*TILE,y*TILE,tx+x,ty+y,kind);
    else if(kind===BRIDGE)bridgeTile(ctx,scene,tx+x,ty+y,x*TILE,y*TILE);
    else {
      details(ctx,kind,tx+x,ty+y,x*TILE,y*TILE,biome);
      litter(ctx,scene,tx+x,ty+y,x,y,kind,biome);
    }
  }
  return layer;
}
function ground(ctx,scene,bounds){
  let cache=terrainCaches.get(scene);
  if(!cache){
    if(terrainCaches.size>=3)terrainCaches.delete(terrainCaches.keys().next().value);
    cache=new Map();terrainCaches.set(scene,cache);
  }
  const x0=Math.max(0,Math.floor(bounds.left/CHUNK)),x1=Math.min(Math.ceil(scene.width/CHUNK),Math.ceil(bounds.right/CHUNK));
  const y0=Math.max(0,Math.floor(bounds.top/CHUNK)),y1=Math.min(Math.ceil(scene.height/CHUNK),Math.ceil(bounds.bottom/CHUNK));
  for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++){
    const key=x+","+y, signature=(scene.biome??scene.theme??"")+chunkSignature(scene,x*CHUNK,y*CHUNK);
    let cached=cache.get(key);
    if(!cached||cached.signature!==signature){
      cached={signature,layer:createGroundChunk(scene,x,y)};cache.set(key,cached);
      if(cache.size>48)cache.delete(cache.keys().next().value);
    }
    ctx.drawImage(cached.layer,x*CHUNK*TILE,y*CHUNK*TILE,cached.layer.width/ART_SCALE,cached.layer.height/ART_SCALE);
  }
}

function waters(ctx,scene,bounds,t){
  const biome=scene.biome,profile=landscapes[biome];
  for(let y=Math.max(0,Math.floor(bounds.top));y<Math.min(scene.height,bounds.bottom);y++)
    for(let x=Math.max(0,Math.floor(bounds.left));x<Math.min(scene.width,bounds.right);x++){
      if(cell(scene,x,y)!==WATER)continue;
      const seed=hash(x,y,3);
      if(seed%4===1)continue;
      const phase=(t*.5+seed%31*.193)%3;
      const rx=x*TILE+2+(seed>>>5)%8+Math.floor(phase);
      const ry=y*TILE+3+(seed>>>9)%9;
      if(phase<2.6){
        px(ctx,profile?.ripple[0]??(phase<.8?"#6eb7aa":"#80c3b3"),rx,ry,Math.round(3+Math.sin(phase*1.2)*4));
        if(phase>.7&&phase<2.1)px(ctx,profile?.ripple[1]??"#add9c4",rx+2,ry-1,2);
        if(seed%4===0)px(ctx,profile?.ripple[0]??"#65afa4",rx+4,ry+3,3);
      }
      const nearBank=cell(scene,x-1,y)!==WATER||cell(scene,x+1,y)!==WATER;
      if(biome==="coast"&&nearBank){
        const foamY=y*TILE+4+Math.floor(phase*2),xx=x*TILE+3;
        px(ctx,"#e4edce",xx,foamY,6);px(ctx,"#b5daca",xx+6,foamY-1,5);px(ctx,"#8dcac0",xx+4,foamY+2,7);
      }
      if(biome==="snow"||biome==="volcanic"||biome==="highland"||biome==="coast"){
        if(biome==="snow"&&nearBank&&seed%3===0){
          px(ctx,"#bbd6d3",rx,ry+3,5,2);px(ctx,"#e6eee1",rx+1,ry+2,4);
        }
        continue;
      }
      if(nearBank && seed%11===0){
        const lx=x*TILE+7,ly=y*TILE+9;
        px(ctx,"#397f78",lx-3,ly,7,2);px(ctx,"#7d9f6b",lx-2,ly-2,5,3);
        px(ctx,"#a2bb7e",lx-2,ly-2,4);px(ctx,"#56948c",lx+1,ly-1,2);
        if(seed%2===0){px(ctx,"#e9bbab",lx-1,ly-4,2,2);px(ctx,"#f8dcd0",lx,ly-5);}
      } else if(seed%6===0){
        px(ctx,"#3c8c88",x*TILE+5,y*TILE+10,5,2);px(ctx,"#5da59a",x*TILE+6,y*TILE+9,3);
      }
    }
}
function bridgeRails(ctx,scene,bounds){
  for(let y=Math.max(0,Math.floor(bounds.top));y<Math.min(scene.height,bounds.bottom+1);y++){
    for(let x=Math.max(0,Math.floor(bounds.left)-1);x<Math.min(scene.width,bounds.right+1);x++){
      if(cell(scene,x,y)!==BRIDGE)continue;
      if(cell(scene,x-1,y)!==BRIDGE && cell(scene,x+1,y)!==BRIDGE)continue;
      const xx=x*TILE,yy=y*TILE;
      for(const side of [-1,1]){
        if(cell(scene,x,y+side)===BRIDGE)continue;
        const postY=yy+(side<0?0:15);
        px(ctx,"#6f5846",xx,postY-2,16,3);px(ctx,"#b69a6d",xx,postY-3,16);
        const pins=[];
        if(cell(scene,x-1,y)!==BRIDGE)pins.push(1);
        if(cell(scene,x+1,y)!==BRIDGE)pins.push(13);
        if(x%3===0&&!pins.length)pins.push(7);
        for(const off of pins){
          px(ctx,"#654d3c",xx+off-1,postY-7,5,10);
          px(ctx,"#a17d52",xx+off,postY-5,3,7);
          px(ctx,"#c4a16d",xx+off,postY-5,1,6);
          px(ctx,"#d4b783",xx+off-1,postY-7,4,2);
          px(ctx,"#e2c694",xx+off,postY-8,3);
        }
        if((x+y)%6===0){
          for(const [dx,dy] of [[1,-2],[3,-1],[5,0],[7,0],[9,-1],[11,-2]]){
            px(ctx,"#688553",xx+dx,postY+dy,3);
            px(ctx,"#91a862",xx+dx+1,postY+dy+1,2);
          }
        }
      }
    }
  }
}
function silhouette(name){
  let layer=silhouettes.get(name);
  if(layer||!atlas.complete||!atlas.naturalWidth)return layer;
  const [,,w,h]=spriteFrame(name);
  layer=document.createElement("canvas");layer.width=Math.round(w*ART_SCALE);layer.height=Math.round(h*ART_SCALE);
  const ctx=layer.getContext("2d");
  ctx.scale(ART_SCALE,ART_SCALE);
  paintSprite(ctx,name,0,0);ctx.globalCompositeOperation="source-in";
  px(ctx,"#253b35",0,0,w,h);silhouettes.set(name,layer);
  return layer;
}
const low = new Set(["flowers","reeds","plate","exit"]);
function shadow(ctx,e,biome){
  if(low.has(e.kind))return;
  const name=landscapeFrame(e,biome),frame=spriteFrame(name);
  if(!frame)return;
  const x=Math.round((e.x+.5)*TILE),y=Math.round((e.y+.5)*TILE+3);
  const [, ,w,h]=frame,large=h>=30;
  const layer=silhouette(name);
  if(!layer)return;
  ctx.save();ctx.translate(x,y);
  ctx.globalAlpha=large?.20:.18;
  ctx.fillStyle="#283a31";ctx.beginPath();
  ctx.ellipse(1,0,Math.max(2,w*(large?.34:.32)),Math.max(.9,w*(large?.055:.08)),0,0,Math.PI*2);ctx.fill();
  ctx.globalAlpha=large?.36:.26;
  ctx.transform(1,0,large?-.39:-.22,large?-.24:-.19,0,0);
  ctx.drawImage(layer,-w/2,-h,w,h);ctx.restore();
}
function gaugeFrame(scene){
  const channels=scene.tideworks?.channels??[];
  const exposed=channels.filter(c=>{const [x,y]=c.cells[0];return scene.tiles[y][x]===c.dryTile;}).length;
  return !exposed?"gauge":exposed===channels.length?"gauge-low":"gauge-mid";
}
function paintEntity(ctx,e,t,player,edit,scene){
  const biome=scene.biome;
  const name=e.kind==="gauge"?gaugeFrame(scene):landscapeFrame(e,biome),frame=spriteFrame(name);
  if(!frame)return;
  const [, ,w,h]=frame,x=Math.round((e.x+.5)*TILE),y=Math.round((e.y+.5)*TILE+3);
  const seed=hash(Math.floor(e.x),Math.floor(e.y),2);
  let bob=0, squash=0;
  if(e.kind==="slime"){
    const p=t*3+(seed%17);
    bob=-Math.round(Math.max(0,Math.sin(p))*2);
    squash=Math.round(Math.max(0,-Math.sin(p))*2);
  }else if((e.kind==="hero"||e.kind==="npc")&&e.moving)bob=-(Math.floor(t*9)%2);
  if(e.kind==="hero"&&e.dash>0)bob-=2;
  ctx.save();
  if(e.hit>0 && Math.floor(t*16)%2)ctx.globalAlpha=.55;
  if(e.kind==="hero"&&e.dash>0){
    const offset={left:[5,0],right:[-5,0],up:[0,4],down:[0,-4]}[e.dir]??[0,3];
    ctx.globalAlpha=.3;
    paintSprite(ctx,name,x-w/2+offset[0],y-h+offset[1]);ctx.globalAlpha=.95;
  }
  paintSprite(ctx,name,x-w/2-squash/2,y-h+bob+squash,w+squash,h-squash);ctx.restore();
  if(e.kind==="crystal"||name==="cauldron"){
    const isAltar=name==="altar", cycle=(t*.55+seed%9)%3;
    const centerY=y-h*(e.kind==="crystal"?.7:.95);
    ctx.save();ctx.globalAlpha=.18;
    ctx.fillStyle="#b5ffe1";ctx.beginPath();ctx.ellipse(x,centerY,isAltar?9:6,isAltar?7:5,0,0,Math.PI*2);ctx.fill();
    ctx.globalAlpha=.75;
    for(let k=0;k<(isAltar?4:2);k++){
      const progress=(cycle+k*1.31)%3;
      const xx=Math.round(x+Math.sin(progress*2.2+k)*5),yy=Math.round(centerY-2-progress*3);
      px(ctx,progress>1.8?"#bce0bd":"#e1f6ca",xx,yy);
      if(isAltar && k===2){px(ctx,"#bbf3d1",xx-1,yy,3);px(ctx,"#bbf3d1",xx,yy-1,1,3);}
    }
    ctx.restore();
  }
  if(e.kind==="crystal"&&e.dial){
    const [dx,dy]=[[0,-1],[1,0],[0,1],[-1,0]][e.bearing??0]??[0,-1];
    ctx.strokeStyle="#f5d894";ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(x,y-13);ctx.lineTo(x+dx*7,y-13+dy*6);ctx.stroke();
    px(ctx,"#fbefc7",x+dx*7-1,y-14+dy*6,3,2);
  }
  if(e.kind==="brazier"&&name.endsWith("-lit")){
    const flameY=y-(e.ember?.role==="goal"?23:e.ember?.role==="source"?20:15);
    const phase=(t*1.1+seed%9)%2;
    ctx.save();ctx.globalAlpha=.12+Math.sin(t*4)*.025;ctx.fillStyle="#8ee8bf";
    ctx.beginPath();ctx.ellipse(x,flameY+3,7,8,0,0,Math.PI*2);ctx.fill();
    ctx.globalAlpha=1-phase*.42;
    px(ctx,"#cbefcb",x+Math.round(Math.sin(t*2)*2),flameY-3-phase*2,1,1);
    ctx.restore();
  }
  if(e.kind==="hero"&&e.carriedFlame){
    const {remaining,max}=e.carriedFlame;
    const weak=max>0&&remaining/max<.3;
    const side=e.dir==="right"?-1:1;
    const wx=x+side*(9+Math.sin(t*3)*1.2);
    const wy=y-7+Math.sin(t*3.8)*1.4;
    ctx.save();
    ctx.globalAlpha=.22;ctx.fillStyle="#7bdec1";ctx.beginPath();ctx.ellipse(wx,wy-3,7,6,0,0,Math.PI*2);ctx.fill();
    ctx.globalAlpha=1;
    const frame="wisp"+Math.floor(t*(weak?11:7))%3;
    const fw=weak?6:8,fh=weak?8:11;
    paintSprite(ctx,frame,wx-fw/2,wy-fh,fw,fh);
    if(Math.floor(t*5)%3!==0)px(ctx,"#cdf4ce",wx+side,wy-fh-2,1,.75);
    ctx.restore();
  }
  if((e.kind==="pine"||e.kind==="oak"||e.kind==="tree") && seed%5===0 && ["meadow","forest",undefined].includes(biome)){
    for(const [dx,dy,s] of [[-8,-1,3],[-5,0,2]]){
      px(ctx,"#ddd0a0",x+dx,y+dy-2,1,2);
      px(ctx,"#ad6250",x+dx-1,y+dy-3,s+1,2);
      px(ctx,"#df8166",x+dx,y+dy-4,s-1,2);
      px(ctx,"#f4d6a6",x+dx,y+dy-4);
    }
  }
  if(e.kind==="hero"&&e.swing>0){
    const ang={up:-Math.PI/2,right:0,down:Math.PI/2,left:Math.PI}[e.dir]??Math.PI/2;
    ctx.save();ctx.translate(x,y-8);ctx.rotate(ang);
    ctx.strokeStyle="#fff3c2";ctx.lineWidth=2;
    ctx.beginPath();ctx.arc(0,0,15,-.95,.9);ctx.stroke();
    ctx.strokeStyle="#e4b979";ctx.lineWidth=1;ctx.beginPath();ctx.arc(0,0,17,-.55,.65);ctx.stroke();
    ctx.rotate((.22-e.swing)*6+.3);paintSprite(ctx,"sword",1,-11,14,14);
    ctx.restore();
  }
  if(e.kind==="npc"&&!edit&&player&&Math.hypot(player.x-e.x,player.y-e.y)<5){
    const yy=y-h-8+Math.round(Math.sin(t*2)*.6);
    px(ctx,"#5b5b46",x-5,yy,10,6);px(ctx,"#f2e3b7",x-5,yy-1,9,5);
    px(ctx,"#f2e3b7",x-3,yy+4,2,2);
    for(const xx of [-3,0,3])px(ctx,"#797155",x+xx,yy+1);
  }
  if(e.kind==="bell"&&e.lit){
    const shimmer=Math.floor(t*2)%3;
    px(ctx,"#fff2ae",x+7+shimmer, y-24-shimmer,2);px(ctx,"#fff2ae",x+8+shimmer,y-25-shimmer);
  }
}
function weather(ctx,biome,bounds,t){
  const left=Math.round(bounds.left*TILE),right=Math.round(bounds.right*TILE);
  const top=Math.round(bounds.top*TILE),bottom=Math.round(bounds.bottom*TILE);
  if(!["snow","volcanic","bamboo","highland","marsh"].includes(biome))return;
  ctx.save();
  const stride=biome==="snow"?36:62;
  for(let j=Math.floor(top/stride)-1;j<=Math.ceil(bottom/stride);j++){
    for(let i=Math.floor(left/stride)-1;i<=Math.ceil(right/stride);i++){
      const seed=hash(i,j,97),p=(t*(biome==="snow"?.52:.27)+((seed>>>7)%310)/100)%3;
      const xx=i*stride+seed%stride+Math.round(Math.sin(t*.6+j)*3+(biome==="snow"?p*4:0));
      const yy=j*stride+(seed>>>9)%stride+Math.round(p*(biome==="snow"?9:-4));
      if(biome==="snow"){ctx.globalAlpha=.45;px(ctx,"#f0f1e9",xx,yy,seed%5===0?2:1,1);}
      else if(biome==="volcanic"){ctx.globalAlpha=.72*(1-p/3);px(ctx,"#f8ab5a",xx,yy,1,2);}
      else if(biome==="marsh"){ctx.globalAlpha=.5*Math.sin(p*Math.PI/3);px(ctx,"#d2d399",xx,yy);}
      else if(seed%4===0){
        ctx.globalAlpha=.11;px(ctx,"#d5e0cd",xx,yy,15,1);px(ctx,"#d5e0cd",xx+4,yy-1,16,1);
        px(ctx,"#d5e0cd",xx+11,yy-2,14,1);
      }
    }
  }
  ctx.restore();
}

function wetCrossings(ctx,scene,bounds,t){
  if(!scene.emberWetCells?.length)return;
  ctx.save();
  for(const [x,y] of scene.emberWetCells){
    if(x+1<bounds.left||x>bounds.right||y+1<bounds.top||y>bounds.bottom||scene.tiles[y][x]==="water")continue;
    const xx=x*TILE,yy=y*TILE,seed=hash(x,y,49);
    ctx.globalAlpha=.58;ctx.fillStyle="#77978e";
    ctx.beginPath();ctx.moveTo(xx+1,yy+7);ctx.lineTo(xx+4,yy+4);ctx.lineTo(xx+9,yy+3);
    ctx.lineTo(xx+14,yy+5);ctx.lineTo(xx+15,yy+9);ctx.lineTo(xx+11,yy+12);ctx.lineTo(xx+4,yy+12);ctx.closePath();ctx.fill();
    ctx.globalAlpha=.72;
    px(ctx,"#a9c8b4",xx+3,yy+6,4.5,.65);px(ctx,"#b7d0b9",xx+9,yy+10,3,.65);
    const ripple=(t*.7+(seed%30)/10)%3;
    if(ripple<2){px(ctx,"#d0d9bf",xx+5,yy+8,1+ripple*1.2,.5);}
  }
  ctx.restore();
}
function editorOverlay(ctx,scene,bounds,view){
  if(view.grid){
    ctx.fillStyle="#193c3750";
    for(let x=Math.max(0,Math.ceil(bounds.left));x<=Math.min(scene.width,bounds.right);x++)
      ctx.fillRect(x*TILE,Math.max(0,bounds.top*TILE),.5,Math.min(scene.height,bounds.bottom)*TILE-Math.max(0,bounds.top*TILE));
    for(let y=Math.max(0,Math.ceil(bounds.top));y<=Math.min(scene.height,bounds.bottom);y++)
      ctx.fillRect(Math.max(0,bounds.left*TILE),y*TILE,Math.min(scene.width,bounds.right)*TILE-Math.max(0,bounds.left*TILE),.5);
  }
  const selected=view.selectedId&&scene.entities.find(e=>e.id===view.selectedId);
  for(const target of [selected,view.hover]){
    if(!target)continue;
    ctx.strokeStyle=target===view.hover?"#fff1af":"#b9ffdb";ctx.lineWidth=1;
    ctx.strokeRect(target.x*TILE+.5,target.y*TILE+.5,TILE-1,TILE-1);
  }
}

/** Draw authored tile and entity data in the current camera. Coordinates in
 * the reusable pixel buffer remain integral at fractional browser zoom levels. */
export function drawWorld(canvas,scene,view={}){
  if(!canvas||!scene)return;
  const t=view.time??0;
  const cam=view.camera??{x:0,y:0,cols:scene.width,rows:scene.height};
  const dpr=Math.min(globalThis.devicePixelRatio||1,2);
  const width=Math.max(1,Math.round(canvas.clientWidth?canvas.clientWidth*dpr:canvas.width));
  const height=Math.max(1,Math.round(canvas.clientHeight?canvas.clientHeight*dpr:canvas.height));
  if(canvas.width!==width)canvas.width=width;
  if(canvas.height!==height)canvas.height=height;
  let buffer=buffers.get(canvas);
  if(!buffer){buffer=document.createElement("canvas");buffers.set(canvas,buffer);}
  const bw=Math.max(1,Math.round(cam.cols*TILE)), bh=Math.max(1,Math.round(cam.rows*TILE));
  if(buffer.width!==bw*ART_SCALE)buffer.width=bw*ART_SCALE;
  if(buffer.height!==bh*ART_SCALE)buffer.height=bh*ART_SCALE;
  const ctx=buffer.getContext("2d");
  ctx.setTransform(ART_SCALE,0,0,ART_SCALE,0,0);ctx.imageSmoothingEnabled=false;
  px(ctx,"#293d35",0,0,bw,bh);
  ctx.translate(-Math.round(cam.x*TILE),-Math.round(cam.y*TILE));
  const bounds={left:cam.x,top:cam.y,right:cam.x+cam.cols,bottom:cam.y+cam.rows};
  ground(ctx,scene,bounds);waters(ctx,scene,bounds,t);bridgeRails(ctx,scene,bounds);wetCrossings(ctx,scene,bounds,t);
  const entities=[...(view.entities??scene.entities)];
  if(view.player)entities.push({...view.player,kind:"hero",carriedFlame:view.carriedFlame});
  const visible=entities.filter(e=>e.x>bounds.left-4 && e.x<bounds.right+4 && e.y>bounds.top-2 && e.y<bounds.bottom+5);
  for(const e of visible)shadow(ctx,e,scene.biome);
  visible.sort((a,b)=>Number(low.has(b.kind))-Number(low.has(a.kind))||a.y-b.y);
  for(const e of visible)paintEntity(ctx,e,t,view.player,view.grid,scene);
  weather(ctx,scene.biome,bounds,t);
  editorOverlay(ctx,scene,bounds,view);
  const out=canvas.getContext("2d");
  out.imageSmoothingEnabled=false;
  out.drawImage(buffer,0,0,width,height);
}
