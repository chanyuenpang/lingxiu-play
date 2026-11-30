const terrain = {grass:"#709552",meadow:"#83a55e",path:"#d9b57a",water:"#4d9caa",bridge:"#bb8b5f",stone:"#8d9b83",floor:"#a97d5a",wall:"#515b63",sand:"#c6b37c"};
const regionalColors={
  bamboo:{grass:"#658b68",meadow:"#8caf78",water:"#408f91"},forest:{grass:"#587b4e",meadow:"#6f9659",water:"#3c8580"},
  marsh:{grass:"#688e76",meadow:"#a2ab75",water:"#588d8e",path:"#af9f74"},coast:{grass:"#97aa72",meadow:"#a9b583",water:"#64adba",sand:"#dfcd99"},
  highland:{grass:"#91956a",meadow:"#b1ac75",path:"#c9ae86",stone:"#879088"},snow:{grass:"#c2d3cb",meadow:"#dde5d4",water:"#799ea8",path:"#acb7af",stone:"#9ea9b2"},
  volcanic:{grass:"#736e68",meadow:"#92877b",path:"#ba9373",water:"#b87958",stone:"#666b6a",sand:"#9b8070"},
  ruin:{grass:"#788778",meadow:"#98a08a",water:"#6b9390",stone:"#a09a8b"}
};
const mapCache=new WeakMap();
export function clearMap(scene){mapCache.delete(scene);}
export function mapBitmap(scene){
  if(mapCache.has(scene))return mapCache.get(scene);
  const unit=5, bitmap=document.createElement("canvas"); bitmap.width=scene.width*unit; bitmap.height=scene.height*unit;
  const c=bitmap.getContext("2d");
  const colors={...terrain,...regionalColors[scene.biome]};
  for(let y=0;y<scene.height;y++)for(let x=0;x<scene.width;x++){
    const tile=scene.tiles[y][x],rand=(x*37+y*47+x*y*13)%23;
    c.fillStyle=colors[tile];c.fillRect(x*unit,y*unit,unit,unit);
    if(tile==="grass"||tile==="meadow"){
      c.fillStyle=rand%3===0?"#284c4026":"#e3e1a428";
      c.fillRect(x*unit+rand%4,y*unit+rand%3,2,1);
    }
    if(tile==="water" && scene.tiles[y-1]?.[x]!=="water"){c.fillStyle="#9ccab0";c.fillRect(x*unit,y*unit,unit,1);}
  }
  for (const e of [...scene.entities].sort((a,b)=>a.y-b.y)){
    const x=e.x*unit+2,y=e.y*unit+2;
    if(["oak","pine","tree","bush","bamboo"].includes(e.kind)){
      c.fillStyle=scene.biome==="snow"?"#799092":scene.biome==="volcanic"?"#555858":"#375e42";c.fillRect(x-4,y-6,8,6);c.fillRect(x-2,y-8,5,10);
      c.fillStyle=scene.biome==="snow"?"#e3e6d5":"#4c7650";c.fillRect(x-3,y-6,5,3);
    }else if(["house","cottage","shrine"].includes(e.kind)){
      c.fillStyle="#584d40";c.fillRect(x-7,y-7,15,9);
      c.fillStyle=e.kind==="house"?"#567c78":e.kind==="shrine"?"#9c9e86":"#ad7659";c.fillRect(x-8,y-10,16,6);c.fillRect(x-5,y-12,10,3);
    }else if(e.kind==="bell"){c.fillStyle="#e8c674";c.fillRect(x-2,y-3,4,4);}
    else if(e.kind==="crystal"){c.fillStyle=e.altar?"#b1eada":"#79c3bd";c.fillRect(x-2,y-3,4,4);}
  }
  mapCache.set(scene,bitmap);return bitmap;
}
export function drawMap(canvas,scene,position,camera){
  if(!canvas||!scene)return;
  const w=Math.max(1,Math.round(canvas.clientWidth)),h=Math.max(1,Math.round(canvas.clientHeight));
  const dpr=Math.min(2,window.devicePixelRatio||1);
  if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
  const c=canvas.getContext("2d");c.setTransform(dpr,0,0,dpr,0,0);c.imageSmoothingEnabled=false;
  c.fillStyle="#24352e";c.fillRect(0,0,w,h);
  const scale=Math.min(w/scene.width,h/scene.height),mw=scene.width*scale,mh=scene.height*scale,ox=(w-mw)/2,oy=(h-mh)/2;
  c.drawImage(mapBitmap(scene),ox,oy,mw,mh);
  if(camera){
    c.fillStyle="#0a191e37";c.beginPath();c.rect(0,0,w,h);
    const left=Math.max(ox,ox+camera.x*scale),top=Math.max(oy,oy+camera.y*scale),right=Math.min(ox+mw,ox+(camera.x+camera.cols)*scale),bottom=Math.min(oy+mh,oy+(camera.y+camera.rows)*scale);
    c.rect(left,top,right-left,bottom-top);c.fill("evenodd");c.strokeStyle="#e8f2ccbd";c.lineWidth=1;c.strokeRect(Math.round(left)+.5,Math.round(top)+.5,Math.max(1,Math.floor(right-left)-1),Math.max(1,Math.floor(bottom-top)-1));
  }
  if(position){
    const px=ox+(position.x+.5)*scale,py=oy+(position.y+.5)*scale;
    c.save();c.translate(px,py);c.rotate(Math.PI/4);c.fillStyle="#232e29";c.fillRect(-4,-4,8,8);c.fillStyle="#fff3ae";c.fillRect(-2.5,-2.5,5,5);c.restore();
  }
}

