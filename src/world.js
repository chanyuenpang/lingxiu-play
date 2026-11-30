import { validateEmberScene } from "./ember.js";

export const TERRAIN = {
  grass: { label: "草地", color: "#7cac56" },
  meadow: { label: "花田", color: "#98b561" },
  path: { label: "泥土小径", color: "#cea669" },
  water: { label: "溪水", color: "#428f9a", blocked: true },
  bridge: { label: "木桥", color: "#96744d" },
  stone: { label: "石砖", color: "#929786" },
  floor: { label: "室内地板", color: "#a48161" },
  wall: { label: "石墙", color: "#576273", blocked: true },
  sand: { label: "沙地", color: "#d7ba88" },
};

export const BIOMES = {
  meadow:{label:"灵田",color:"#91ac66"}, forest:{label:"古林",color:"#48795c"},
  bamboo:{label:"竹海",color:"#669b82"}, marsh:{label:"云泽",color:"#839685"},
  coast:{label:"海滨",color:"#72adaf"}, highland:{label:"山岭",color:"#909987"},
  snow:{label:"雪原",color:"#b7cdd5"}, volcanic:{label:"赤岩",color:"#b98470"},
  ruin:{label:"遗墟",color:"#838b91"},
};

// Bounds are relative to the foot of a sprite, in tile units.
export const ENTITIES = {
  sluice: {label:"潮闸",color:"#91aba7",verb:"转动",bounds:[-.35,-.32,.35,.18]},
  gauge: {label:"水尺",color:"#81afc0",verb:"观测",bounds:[-.12,-.19,.12,.1]},
  brazier: {label:"传火盏",color:"#d59a65",verb:"引火",bounds:[-.28,-.26,.28,.18]},
  landmark: { label:"地标", color:"#c0aa85", verb:"察看" },
  bamboo: { label: "青竹丛", color: "#5d986d", bounds: [-.28,-.36,.28,.12] },
  crystal: { label: "灵晶", color: "#76d8c1", verb: "参悟", bounds: [-.35,-.28,.35,.18] },
  tree: { label: "阔叶树", color: "#3c6946", bounds: [-.36,-.45,.36,.12] },
  oak: { label: "古槐", color: "#446b40", bounds: [-.38,-.45,.38,.15] },
  pine: { label: "苍松", color: "#355d49", bounds: [-.32,-.36,.32,.12] },
  bush: { label: "灌木", color: "#608c48", bounds: [-.30,-.25,.30,.18] },
  rock: { label: "苔石", color: "#80908b", bounds: [-.32,-.28,.32,.21] },
  flowers: { label: "山花", color: "#edbe79" },
  reeds: { label: "芦苇", color: "#92a057" },
  fence: { label: "木篱笆", color: "#996c45", bounds: [-.48,-.15,.48,.15] },
  house: { label: "剑庐", color: "#ae6550", verb: "进入", bounds: [-1.60,-1.75,1.60,-.20] },
  cottage: { label: "丹房", color: "#aa805d", verb: "进入", bounds: [-1.35,-1.50,1.35,-.20] },
  shrine: { label: "石窟入口", color: "#869c92", verb: "进入", bounds: [-1.1,-1.1,1.1,-.22] },
  well: { label: "灵泉井", color: "#929587", verb: "取水", bounds: [-.51,-.50,.51,.10] },
  crate: { label: "木匣", color: "#b18752", verb: "推动", bounds: [-.43,-.43,.43,.43] },
  plate: { label: "太极阵盘", color: "#8e9699", verb: "查看" },
  gate: { label: "封灵石门", color: "#777f83", verb: "查看", bounds: [-.5,-.48,.5,.48] },
  chest: { label: "储物匣", color: "#c89952", verb: "打开", bounds: [-.39,-.26,.39,.26] },
  bell: { label: "镇脉阵眼", color: "#e5bb64", verb: "结印", bounds: [-.35,-.25,.35,.15] },
  sign: { label: "石碑", color: "#b48a56", verb: "阅读", bounds: [-.2,-.20,.2,.12] },
  npc: { label: "门人", color: "#da997c", verb: "交谈", bounds: [-.22,-.23,.22,.18] },
  slime: { label: "云狐", color: "#8aba72" },
  pot: { label: "陶罐", color: "#b67e67", verb: "打碎", pitch: 784, bounds: [-.25,-.24,.25,.20] },
  lamp: { label: "引灵灯", color: "#e1b76d", pitch: 659, bounds: [-.15,-.15,.15,.12] },
  exit: { label: "出口", color: "#9da99a", verb: "离开" },
  bed: { label: "调息卧榻", color: "#a07168", verb: "调息", bounds: [-.50,-.70,.50,.16] },
  table: { label: "石案", color: "#94714e", pitch: 523, bounds: [-.65,-.45,.65,.18] },
  book: { label: "功法典籍", color: "#b7a17b", verb: "阅读", bounds: [-.36,-.23,.36,.20] },
};

const identifier = value => typeof value === "string" && value.length > 0 && value.length <= 128;
const check = (condition, message) => { if (!condition) throw new Error(message); };
export const inBounds = (scene, x, y) =>
  Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < scene.width && y < scene.height;

export function blocksFootprint(entity,x,y,radius) {
  if (entity.dead || (entity.kind === "gate" && entity.open)) return false;
  const box=ENTITIES[entity.kind].bounds;
  return !!box && x+radius > entity.x+box[0] && y+radius > entity.y+box[1] &&
    x-radius < entity.x+box[2] && y-radius < entity.y+box[3];
}

function validateLocationShape(target, where) {
  check(target && typeof target === "object" && !Array.isArray(target) &&
    identifier(target.sceneId) && Number.isInteger(target.x) && Number.isInteger(target.y),
  where + "：入口数据格式无效。");
}

function validateTideworks(scene, strict) {
  if (scene.tideworks==null) return;
  const channels=scene.tideworks.channels;
  const detail=scene.name+"：引潮水道";
  check(Array.isArray(channels)&&channels.length<=128,detail+"列表无效。");
  const ids=new Set(),tiles=new Set(),actors=new Map(scene.entities.map(e=>[e.id,e]));
  for(const channel of channels) {
    check(channel && identifier(channel.id) && !ids.has(channel.id),detail+" ID 重复或为空。");
    ids.add(channel.id);
    check(channel.name==null || identifier(channel.name),detail+"名称无效。");
    check(Object.hasOwn(TERRAIN,channel.dryTile)&&!TERRAIN[channel.dryTile].blocked,detail+"必须选择可通行的退潮地形。");
    check(Array.isArray(channel.cells) && channel.cells.length>0,detail+"缺少格子。");
    for(const cell of channel.cells) {
      check(Array.isArray(cell) && cell.length===2 && inBounds(scene,cell[0],cell[1]),detail+"坐标无效。");
      const key=cell.join(",");
      check(!tiles.has(key),detail+"格子重复。");tiles.add(key);
      if(strict)check(scene.tiles[cell[1]][cell[0]]==="water",detail+"的原始地形应为水。");
    }
    check(Array.isArray(channel.when)&&channel.when.length>0,detail+"缺少闸门条件。");
    const links=new Set();
    for(const rule of channel.when){
      check(rule && identifier(rule.id) && typeof rule.open==="boolean" && !links.has(rule.id),detail+"闸门条件无效。");
      links.add(rule.id);
      if(strict)check(actors.get(rule.id)?.kind==="sluice",detail+"引用的潮闸不存在。");
    }
  }
}

function validateAtlas(atlas, scenes) {
  if (atlas == null) return;
  check([atlas.width,atlas.height].every(n=>Number.isInteger(n)&&n>0&&n<=32),
    "世界图志：宽高须为 1 至 32 的整数。");
  check(Array.isArray(atlas.cells),"世界图志：区域列表无效。");
  const coordinates=new Set(), regions=new Set();
  for (const cell of atlas.cells) {
    check(cell && inBounds(atlas,cell.x,cell.y),"世界图志：格坐标越界。");
    check(scenes.has(cell.sceneId),"世界图志：区域引用不存在。");
    const key=cell.x+","+cell.y;
    check(!coordinates.has(key) && !regions.has(cell.sceneId),"世界图志：重复格坐标或地图 ID。");
    check(typeof cell.biome==="string" && Object.hasOwn(BIOMES,cell.biome),"世界图志：未知地貌。");
    coordinates.add(key);regions.add(cell.sceneId);
  }
}

function validateWorldShape(world) {
  check(world?.version === 1, "世界数据版本不受支持，需要 version 1。");
  check(identifier(world.id) && identifier(world.name), "世界需要有效的 ID 和名称。");
  check(Array.isArray(world.scenes) && world.scenes.length > 0 && world.scenes.length <= 128, "世界需要 1 至 128 张地图。");
  const scenes = new Map();
  for (const scene of world.scenes) {
    check(identifier(scene?.id) && identifier(scene.name) && !scenes.has(scene.id), "地图 ID 重复，或缺少地图名称。");
    scenes.set(scene.id, scene);
    const where = scene.name;
    check([scene.width, scene.height].every(n => Number.isInteger(n) && n > 0 && n <= 256), where + "：地图尺寸超出范围。");
    check(Array.isArray(scene.tiles) && scene.tiles.length === scene.height, where + "：地形行数与高度不符。");
    for (const [y, row] of scene.tiles.entries()) {
      check(Array.isArray(row) && row.length === scene.width, where + "：第 " + (y + 1) + " 行宽度不符。");
      check(row.every(t => typeof t === "string" && Object.hasOwn(TERRAIN, t)), where + "：地形中包含未知类型。");
    }
    check(Array.isArray(scene.entities) && scene.entities.length <= 16000, where + "：实体列表无效。");
    const entities = new Map();
    for (const e of scene.entities) {
      check(identifier(e?.id) && !entities.has(e.id), where + "：实体 ID 重复或为空。");
      entities.set(e.id, e);
      check(Object.hasOwn(ENTITIES, e.kind), where + "：未知实体类型 " + e.kind);
      check(inBounds(scene, e.x, e.y), where + "：" + e.id + " 的位置越界。");
      check(e.name == null || identifier(e.name), where + "：" + e.id + " 的名称无效。");
      check(e.lines == null || (Array.isArray(e.lines) && e.lines.every(l => typeof l === "string")), where + "：" + e.id + " 的对话必须是文本列表。");
      check(e.note == null || identifier(e.note), where + "：" + e.id + " 的音符无效。");
      check(e.initialOpen == null || (e.kind==="sluice"&&typeof e.initialOpen==="boolean"),where+"：潮闸初始状态无效。");
      if(e.rumor!=null)check(e.kind==="chest"&&identifier(e.rumor.title)&&identifier(e.rumor.clue),where+"：传闻需要标题和线索。");
      check(e.altar == null || (e.kind === "crystal" && typeof e.altar === "boolean"), where + "：" + e.id + " 的灵台属性无效。");
      check(e.stone == null || (e.kind === "crate" && typeof e.stone === "boolean"), where + "：" + e.id + " 的镇脉石属性无效。");
      check(e.dial == null || (e.kind==="crystal" && typeof e.dial==="boolean"),where+"：镜阵属性无效。");
      check(e.bearing == null || (e.dial && Number.isInteger(e.bearing) && e.bearing>=0 && e.bearing<4),where+"：天镜初始朝向无效。");
      if(e.waymarks!=null) check(e.kind==="bell" && Array.isArray(e.waymarks) && e.waymarks.length>0 && e.waymarks.every(r=>identifier(r?.sceneId)&&identifier(r.id)),where+"：寻碑条件格式无效。");
      if(e.alignments!=null) check(e.kind==="bell" && Array.isArray(e.alignments) && e.alignments.length>0 && e.alignments.every(r=>identifier(r?.id)&&Number.isInteger(r.bearing)&&r.bearing>=0&&r.bearing<4),where+"：天镜朝向格式无效。");
      if(e.guardians!=null) check(e.kind==="bell" && Array.isArray(e.guardians) && e.guardians.length>0 && e.guardians.every(identifier),where+"：守阵灵兽格式无效。");
      for (const key of ["clue","questHint"]) check(e[key] == null || typeof e[key] === "string", where + "：" + e.id + " 的指引必须为文本。");
      check(e.link == null || identifier(e.link), where + "：" + e.id + " 的机关连接格式无效。");
      if (e.target != null) validateLocationShape(e.target, where + " / " + e.id);
      if (e.melody != null) {
        check(e.kind === "bell" && Array.isArray(e.melody) && e.melody.length > 0 && e.melody.length <= 32 &&
          e.melody.every(identifier), where + "：" + e.id + " 的曲谱格式无效。");
      }
      if (e.reward != null) {
        check(typeof e.reward === "object" && !Array.isArray(e.reward) && Object.entries(e.reward).every(
          ([k,v]) => k==="relic" ? identifier(v) : ["potion","coins"].includes(k) && Number.isSafeInteger(v) && v >= 0 && v <= 9999
        ), where + "：" + e.id + " 的奖励无效。");
      }
    }
  }
  for(const scene of scenes.values()){
    validateTideworks(scene,false);
    validateEmberScene(scene,false);
  }
  validateLocationShape(world.start, "世界起点");
  validateAtlas(world.atlas,scenes);
  return scenes;
}

// Drafts keep structural guarantees but may temporarily contain dangling
// links or invalid landing points while the author repairs the map.
export function validateDraftWorld(world) {
  validateWorldShape(world);
  return world;
}

export function validateWorld(world) {
  const scenes = validateWorldShape(world);
  for (const scene of scenes.values()) {
    const where = scene.name;
    validateTideworks(scene,true);
    validateEmberScene(scene,true);
    const entities = new Map(scene.entities.map(entity => [entity.id, entity]));
    for (const e of scene.entities) {
      if(e.waymarks) check(e.waymarks.every(r=>scenes.get(r.sceneId)?.entities.some(mark=>mark.id===r.id&&["landmark","sign","book"].includes(mark.kind))),where+"：潮碑引用无效。");
      if(e.alignments) check(e.alignments.every(r=>entities.get(r.id)?.dial),where+"：天镜引用无效。");
      if(e.guardians) check(e.guardians.every(id=>entities.get(id)?.kind==="slime"),where+"：守阵灵兽引用无效。");
      if (e.melody != null) {
        check(e.melody.every(id => entities.get(id)?.note), where + "：" + e.id + " 的曲谱必须引用本地图的发声物件。");
      }
      if (e.link) {
        const target = entities.get(e.link);
        const allowed = e.kind === "gate" ? ["plate"] : e.kind === "bell" ? ["plate","book"] : [];
        check(target && allowed.includes(target.kind), where + "：" + e.id + " 的机关连接无效。");
      }
    }
  }
  function destination(target, where) {
    const dest = scenes.get(target?.sceneId);
    check(dest && inBounds(dest, target.x, target.y), where + "：目标地图或坐标无效。");
    check(!TERRAIN[dest.tiles[target.y][target.x]].blocked, where + "：落脚点位于不可通行的地形。");
    const blocker=dest.entities.find(e => blocksFootprint(e,target.x,target.y,.17));
    check(!blocker, where + "：落脚点被实体 " + (blocker?.name || blocker?.id) + " 挡住。");
  }
  destination(world.start, "世界起点");
  for (const scene of scenes.values()) {
    for (const e of scene.entities) {
      if (e.target) destination(e.target, scene.name + " / " + e.id);
    }
  }
  return world;
}

export async function loadDefaultWorld() {
  const response = await fetch(new URL("../data/world.json", import.meta.url));
  if (!response.ok) throw new Error("无法读取世界数据（" + response.status + "）");
  return validateWorld(await response.json());
}

export function worldSignature(world) {
  const canonical = JSON.stringify(world, (_, value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
  let hash = 2166136261;
  for (let i = 0; i < canonical.length; i++) hash = Math.imul(hash ^ canonical.charCodeAt(i), 16777619);
  return canonical.length.toString(36) + "-" + (hash >>> 0).toString(36);
}
