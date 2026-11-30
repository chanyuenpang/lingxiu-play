import { frames } from "../assets/field-atlas.js";

export const atlas = new Image();
atlas.src = new URL("../assets/field-atlas.png", import.meta.url).href;
export const artReady = atlas.decode();
export const ART_SCALE = 2;
const logicalFrames=Object.fromEntries(Object.entries(frames).map(([key,[x,y,w,h]])=>
  [key,[x,y,w/ART_SCALE,h/ART_SCALE]]));

export function spriteFrame(name) {
  return logicalFrames[name];
}

export function paintSprite(ctx, name, x, y, width, height) {
  const frame = frames[name];
  if (!frame || !atlas.complete || !atlas.naturalWidth) return;
  const [sx, sy, sw, sh] = frame;
  ctx.drawImage(atlas, sx, sy, sw, sh, Math.round(x*2)/2, Math.round(y*2)/2,
    width ?? sw/ART_SCALE, height ?? sh/ART_SCALE);
}

const poses = new Set(["up", "right", "down", "left"]);
export function entityFrame(entity) {
  const kind = entity.kind;
  const variant = Math.abs(Number.isInteger(entity.variant) ? entity.variant : Math.round(entity.x * 13 + entity.y * 31));
  if (kind === "tree" || kind === "oak") return "oak" + variant % 3;
  if (kind === "pine") return "pine" + variant % 6;
  if (kind === "bamboo") return "bamboo" + variant % 3;
  if (kind === "landmark") return "landmark" + variant % 6;
  if (kind === "sluice") return (entity.open ?? entity.initialOpen) ? "sluice-open" : "sluice";
  if (kind === "brazier") {
    const role = entity.ember?.role ?? "relay";
    return "ember-" + role + (entity.lit || role === "source" ? "-lit" : "");
  }
  if (kind === "crystal" && entity.altar) return "altar";
  if (kind === "crate" && entity.stone) return "seal-block";
  if (entity.note && (kind === "table" || kind === "pot" || kind === "lamp")) {
    return { table: "sword-stone", pot: "jade-chime", lamp: "cauldron" }[kind];
  }
  if (kind === "rock") return "rock" + variant % 3;
  if (kind === "flowers" || kind === "bush") return kind + variant % 4;
  if (kind === "bell" && entity.lit) return "bell-lit";
  if ((kind === "chest" || kind === "gate") && entity.open) return kind + "-open";
  if (kind === "plate" && entity.active) return "plate-active";
  const pose = poses.has(entity.dir) ? entity.dir : "down";
  if (kind === "hero") return "hero-" + pose;
  if (kind === "npc") return "npc" + variant % 3 + "-" + pose;
  return kind;
}

export function landscapeFrame(entity,biome){
  const base=entityFrame(entity),tree=["tree","oak","pine","bamboo"].includes(entity.kind);
  const n=Math.abs(Math.round(entity.x*19+entity.y*7))%3;
  if(biome==="volcanic"){
    if(tree)return "ash"+n;
    if(frames["basalt-"+base])return "basalt-"+base;
  }
  if(biome==="coast"&&tree)return "coast-pine"+n;
  if(biome==="highland"&&tree&&n!==0)return "coast-pine"+n;
  if(biome==="marsh"&&tree)return "willow"+n;
  if(biome==="bamboo"&&tree&&n!==0)return "bamboo"+n;
  if(frames[biome+"-"+base])return biome+"-"+base;
  return base;
}

/** Paint a crisp centered inventory icon. Used by the inventory and hotbar. */
export function drawItem(canvas, kind) {
  if (!canvas) return;
  const name = { bell: "bell-item", hero: "hero-portrait" }[kind] ?? kind;
  canvas.dataset.item = kind;
  if (!atlas.complete || !atlas.naturalWidth) {
    artReady.then(() => {
      if (canvas.dataset.item === kind) drawItem(canvas, kind);
    }).catch(() => {});
    return;
  }
  const resolved = frames[name] ? name : entityFrame({kind, x: 0, y: 0});
  const frame = logicalFrames[resolved];
  if (!frame) return;
  const ctx = canvas.getContext("2d");
  const w = canvas.width, h = canvas.height;
  const rawScale = Math.min(w / frame[2], h / frame[3]) * .88;
  const scale = rawScale >= 1 ? Math.max(1, Math.floor(rawScale)) : rawScale;
  const sw = Math.round(frame[2] * scale), sh = Math.round(frame[3] * scale);
  ctx.clearRect(0, 0, w, h);
  ctx.imageSmoothingEnabled = false;
  paintSprite(ctx, resolved, (w - sw) / 2, (h - sh) / 2, sw, sh);
}
