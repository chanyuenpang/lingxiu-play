import { BIOMES, ENTITIES, TERRAIN, inBounds, validateDraftWorld, validateWorld } from "./world.js";
import { readTideConfig, reviseTideChannels, tideInspector, waterRectangle } from "./tide-editor.js";

const copy = value => typeof structuredClone === "function"
  ? structuredClone(value)
  : JSON.parse(JSON.stringify(value));

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const escapeHtml = value => String(value ?? "")
  .replaceAll("&", "&amp;")
  .replaceAll("<", "&lt;")
  .replaceAll(">", "&gt;")
  .replaceAll('"', "&quot;");

function slug(value) {
  const safe = String(value || "scene")
    .trim().toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return safe || "scene";
}

function firstKey(record) {
  return Object.keys(record)[0];
}

export class Editor {
  constructor(world, {
    onChange,
    onPlay,
    onSave,
    onExport,
    onImport,
    onMessage,
  } = {}) {
    validateDraftWorld(world);
    this.world = copy(world);
    this.callbacks = { onChange, onPlay, onSave, onExport, onImport, onMessage };
    this.sceneId = this.world.start.sceneId || this.world.scenes[0].id;
    this.layer = "terrain";
    this.tool = "paint";
    this.terrain = Object.hasOwn(TERRAIN, "grass") ? "grass" : firstKey(TERRAIN);
    this.entityKind = Object.hasOwn(ENTITIES, "npc") ? "npc" : firstKey(ENTITIES);
    this.brushSize = 1;
    this.camera = { x: 0, y: 0, cols: 20, rows: 14 };
    this.hover = null;
    this.grid = true;
    this.selectedId = null;
    this.pickingStart = false;
    this.tideChannel = "";
    this.tidePicker = null;
    this.atlasOpen = false;
    this.atlasSlot = null;
    this.atlasNewBiome = Object.keys(BIOMES)[0];
    this.atlasNewName = "";
    this.newSceneFormOpen = false;
    this.newSceneDraft = { name: "", width: 24, height: 18, theme: "indoor" };
    this.lastSurfaceSceneId = this.world.atlas?.cells.find(cell => cell.sceneId === this.sceneId)?.sceneId || null;
    this.undoStack = [];
    this.redoStack = [];
    this.container = null;
    this.root = null;
    this._pointerDown = false;
    this._gesture = null;
    this._clampCamera();
  }

  get scene() {
    return this.world.scenes.find(scene => scene.id === this.sceneId) || this.world.scenes[0];
  }

  get view() {
    return {
      camera: { ...this.camera },
      hover: this.hover ? { ...this.hover } : null,
      grid: this.grid,
      selectedId: this.selectedId,
    };
  }

  mount(container) {
    if (!container || typeof container.replaceChildren !== "function") {
      throw new TypeError("Editor.mount(container) 需要一个 DOM 容器。");
    }
    this.container = container;
    this.root = document.createElement("section");
    this.root.className = "world-editor";
    this.root.addEventListener("click", event => this._handleClick(event));
    this.root.addEventListener("change", event => this._handleChange(event));
    this.container.replaceChildren(this.root);
    this.render();
    return this;
  }

  setViewport(cols, rows) {
    if (!Number.isFinite(cols) || !Number.isFinite(rows) || cols <= 0 || rows <= 0) {
      throw new RangeError("视口尺寸必须是正数。");
    }
    this.camera.cols = cols;
    this.camera.rows = rows;
    this._clampCamera();
    return this.view;
  }

  chooseScene(sceneId) {
    if (!this.world.scenes.some(scene => scene.id === sceneId)) return false;
    this.sceneId = sceneId;
    this.tideChannel="";this.tidePicker=null;
    const atlasCell = this.world.atlas?.cells.find(cell => cell.sceneId === sceneId);
    if (atlasCell) {
      this.lastSurfaceSceneId = sceneId;
      this.atlasSlot = { x: atlasCell.x, y: atlasCell.y };
    }
    this.selectedId = null;
    this.hover = null;
    this.camera.x = 0;
    this.camera.y = 0;
    this._clampCamera();
    this.render();
    return true;
  }

  configureAtlas(sceneId = this.scene.id, { width = 5, height = 4, x = 2, y = 2, biome = this.atlasNewBiome } = {}) {
    if (this.world.atlas || !this._sceneById(sceneId) || !BIOMES[biome]) return false;
    if (![width,height,x,y].every(Number.isInteger) || width < 1 || height < 1 || width > 32 || height > 32 || x < 0 || y < 0 || x >= width || y >= height) return false;
    const scene = this._sceneById(sceneId);
    if (scene.theme && scene.theme !== "outdoor") {
      this._message("独立室内或洞窟不能作为地表图志分区。", "error");
      return false;
    }
    const priorBiome = scene.biome;
    const atlas = { width, height, cells: [{ sceneId, x, y, biome }] };
    this.world.atlas = copy(atlas);
    scene.biome = biome;
    this.lastSurfaceSceneId = sceneId;
    this.atlasSlot = { x, y };
    this._record({
      label: "configure-atlas",
      change: { kind: "atlas", sceneIds: [sceneId], worldMeta: true },
      undo: () => {
        delete this.world.atlas;
        const target = this._sceneById(sceneId);
        priorBiome === undefined ? delete target.biome : target.biome = priorBiome;
      },
      redo: () => { this.world.atlas = copy(atlas); this._sceneById(sceneId).biome = biome; },
    });
    return true;
  }

  resizeAtlas(width, height) {
    const atlas = this.world.atlas;
    if (!atlas || !Number.isInteger(width) || !Number.isInteger(height) || width < atlas.width || height < atlas.height || width > 32 || height > 32 || (width === atlas.width && height === atlas.height)) return false;
    const before = { width: atlas.width, height: atlas.height };
    const after = { width, height };
    Object.assign(atlas, after);
    this._record({
      label: "resize-atlas",
      change: { kind: "atlas", sceneIds: [], worldMeta: true },
      undo: () => Object.assign(this.world.atlas, before),
      redo: () => Object.assign(this.world.atlas, after),
    });
    return true;
  }

  selectAtlasSlot(x, y) {
    const atlas = this.world.atlas;
    if (!atlas || !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= atlas.width || y >= atlas.height) return false;
    this.atlasSlot = { x, y };
    const cell = atlas.cells.find(item => item.x === x && item.y === y);
    if (cell) this.chooseScene(cell.sceneId);
    else this.render();
    return true;
  }

  expandSurface(name = `新地表 ${this.world.atlas?.cells.length + 1}`, { x = this.atlasSlot?.x, y = this.atlasSlot?.y, biome = this.atlasNewBiome } = {}) {
    const atlas = this.world.atlas;
    if (!atlas || !BIOMES[biome] || !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= atlas.width || y >= atlas.height || atlas.cells.some(cell => cell.x === x && cell.y === y)) return false;
    const used = new Set(this.world.scenes.map(scene => scene.id));
    const base = slug(name || "surface");
    let id = base;
    for (let index = 2; used.has(id); index++) id = `${base}-${index}`;
    const width = 42, height = 26;
    const tiles = Array.from({ length: height }, () => Array(width).fill("grass"));
    for (const px of [20,21]) for (const py of [0,1,height-2,height-1]) tiles[py][px] = "path";
    for (const py of [12,13]) for (const px of [0,1,width-2,width-1]) tiles[py][px] = "path";
    const scene = { id, name: String(name).trim() || id, width, height, theme: "outdoor", biome, tiles, entities: [] };
    const cell = { sceneId: id, x, y, biome };
    const sceneIndex = this.world.scenes.length;
    this.world.scenes.push(scene);
    atlas.cells.push(cell);
    this.sceneId = id;
    this.lastSurfaceSceneId = id;
    this.atlasSlot = { x, y };
    this.camera.x = this.camera.y = 0;
    this._record({
      label: "expand-surface",
      change: { kind: "atlas", sceneIds: [id], worldMeta: true },
      undo: () => {
        this.world.scenes = this.world.scenes.filter(item => item.id !== id);
        this.world.atlas.cells = this.world.atlas.cells.filter(item => item.sceneId !== id);
      },
      redo: () => {
        this.world.scenes.splice(sceneIndex, 0, copy(scene));
        this.world.atlas.cells.push({ ...cell });
      },
    });
    return this.scene;
  }

  updateAtlasRegion({ name, biome } = {}) {
    const atlas = this.world.atlas;
    const cell = atlas?.cells.find(item => item.sceneId === this.scene.id);
    if (!cell) return false;
    const sceneId = this.scene.id;
    const before = { name: this.scene.name, biome: cell.biome, sceneBiome: this.scene.biome };
    const nextName = name == null ? before.name : String(name).trim();
    const nextBiome = biome == null ? before.biome : biome;
    if (!nextName || !BIOMES[nextBiome] || (nextName === before.name && nextBiome === before.biome)) return false;
    const after = { name: nextName, biome: nextBiome, sceneBiome: nextBiome };
    const apply = value => {
      const targetScene = this._sceneById(sceneId);
      const targetCell = this.world.atlas.cells.find(item => item.sceneId === sceneId);
      targetScene.name = value.name;
      value.sceneBiome === undefined ? delete targetScene.biome : targetScene.biome = value.sceneBiome;
      targetCell.biome = value.biome;
    };
    apply(after);
    this._record({
      label: "edit-atlas-region",
      change: { kind: "atlas", sceneIds: [sceneId], worldMeta: true },
      undo: () => apply(before),
      redo: () => apply(after),
    });
    return true;
  }

  pan(dx, dy) {
    this.camera.x += Number.isFinite(dx) ? Math.trunc(dx) : 0;
    this.camera.y += Number.isFinite(dy) ? Math.trunc(dy) : 0;
    this._clampCamera();
    return this.view;
  }

  setLayer(layer) {
    if (!['terrain', 'entities', 'inspect'].includes(layer)) return false;
    this.layer = layer;
    if (layer === "inspect") this.tool = "select";
    this.render();
    return true;
  }

  setTool(tool) {
    if (!['paint', 'place', 'erase', 'select'].includes(tool)) return false;
    this.tool = tool;
    if (tool === "paint") this.layer = "terrain";
    if (tool === "place") this.layer = "entities";
    if (tool === "select") this.layer = "inspect";
    this.render();
    return true;
  }

  setBrush(kind) {
    if (Object.hasOwn(TERRAIN, kind)) {
      this.terrain = kind;
      this.layer = "terrain";
      this.tool = "paint";
    } else if (Object.hasOwn(ENTITIES, kind)) {
      this.entityKind = kind;
      this.layer = "entities";
      this.tool = "place";
    } else {
      return false;
    }
    this.render();
    return true;
  }

  pointer(type, cell, event = {}) {
    const action = String(type).replace(/^pointer/, "").toLowerCase();
    const validCell = cell && inBounds(this.scene, cell.x, cell.y)
      ? { x: cell.x, y: cell.y }
      : null;
    this.hover = validCell;
    if(this.tidePicker){
      if(validCell&&(action==="down"||action==="click")){
        if(!this.tidePicker.first){this.tidePicker.first=validCell;this._message("再点击潮道范围的对角。");}
        else{
          const cells=waterRectangle(this.scene,this.tidePicker.first,validCell);
          const config={...this.tidePicker.config,cells};this.tidePicker=null;this._setTideChannel(config);
        }
      }
      return false;
    }

    if (action === "move" && !this._pointerDown) return false;
    if (action === "leave" || action === "cancel") {
      this.hover = null;
      return this._finishGesture();
    }
    if (action === "up") return this._finishGesture();
    if (!validCell) return false;

    if (this.pickingStart && (action === "down" || action === "click")) {
      this.pickingStart = false;
      const changed = this.setStart(validCell);
      if (!changed) this.pickingStart = true;
      this.render();
      return changed;
    }

    if (action === "down") {
      this._pointerDown = true;
      this._beginGesture();
    }

    if (!["down", "move", "click"].includes(action)) return false;
    if (action === "click") this._beginGesture();
    const erase = this.tool === "erase" || event.button === 2 || (event.buttons & 2) === 2 || event.erase === true;
    const changed = this._applyAt(validCell, erase);

    if (action === "click") {
      this._gesture.changed ||= changed;
      return this._commitGesture();
    }
    this._gesture.changed ||= changed;
    return changed;
  }

  undo() {
    this.tidePicker=null;
    const entry = this.undoStack.pop();
    if (!entry) return false;
    entry.undo();
    this.redoStack.push(entry);
    this._restoreSceneAfterHistory();
    this._changed("已撤销", entry.change);
    return true;
  }

  redo() {
    const entry = this.redoStack.pop();
    if (!entry) return false;
    entry.redo();
    this.undoStack.push(entry);
    this._restoreSceneAfterHistory();
    this._changed("已重做", entry.change);
    return true;
  }

  addScene(name = `新地图 ${this.world.scenes.length + 1}`, options = {}) {
    const used = new Set(this.world.scenes.map(scene => scene.id));
    const base = slug(options.id || name);
    let id = base;
    for (let i = 2; used.has(id); i++) id = `${base}-${i}`;
    const width = clamp(Math.trunc(options.width || 24), 1, 256);
    const height = clamp(Math.trunc(options.height || 18), 1, 256);
    const terrain = options.terrain && TERRAIN[options.terrain]
      ? options.terrain
      : (options.theme === "indoor" && TERRAIN.floor ? "floor" : (TERRAIN.grass ? "grass" : firstKey(TERRAIN)));
    const added = {
      id,
      name: String(name).trim() || id,
      width,
      height,
      tiles: Array.from({ length: height }, () => Array(width).fill(terrain)),
      entities: [],
      ...(options.theme ? { theme: options.theme } : {}),
    };
    const index = this.world.scenes.length;
    this.world.scenes.push(added);
    this.sceneId = id;
    this.selectedId = null;
    this.camera.x = 0;
    this.camera.y = 0;
    this._record({
      label: "add-scene",
      change: { kind: "scenes", sceneIds: [id], worldMeta: true },
      undo: () => { this.world.scenes = this.world.scenes.filter(scene => scene.id !== id); },
      redo: () => { this.world.scenes.splice(index, 0, copy(added)); },
    });
    return this.scene;
  }

  setStart(cell = this.hover) {
    if (!cell || !inBounds(this.scene, cell.x, cell.y)) return false;
    if (TERRAIN[this.scene.tiles[cell.y][cell.x]]?.blocked) {
      this._message("出生点不能放在阻挡地形上。", "error");
      return false;
    }
    const before = { ...this.world.start };
    const after = { sceneId: this.scene.id, x: cell.x, y: cell.y };
    this.world.start = after;
    this._record({
      label: "set-start",
      change: { kind: "world-meta", sceneIds: [...new Set([before.sceneId, after.sceneId])], worldMeta: true },
      undo: () => { this.world.start = { ...before }; },
      redo: () => { this.world.start = { ...after }; },
    });
    return true;
  }

  pickStart(active = !this.pickingStart) {
    this.pickingStart = Boolean(active);
    this._message(this.pickingStart ? "请在地图上点击新的出生格。" : "已取消设置出生点。", "info");
    this.render();
    return this.pickingStart;
  }

  updateSelected(patch) {
    const entity = this._selectedEntity();
    if (!entity || !patch || typeof patch !== "object") return false;
    const sceneId = this.scene.id;
    const entityId = entity.id;
    const before = copy(entity);
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined || value === "") delete entity[key];
      else entity[key] = copy(value);
    }
    const after = copy(entity);
    this._record({
      label: "edit-entity",
      change: { kind: "entities", sceneIds: [sceneId] },
      undo: () => this._replaceEntity(sceneId, entityId, before),
      redo: () => this._replaceEntity(sceneId, entityId, after),
    });
    return true;
  }

  updateEmberWetCells(cells) {
    const sceneId = this.scene.id;
    const before = this.scene.emberWetCells ? copy(this.scene.emberWetCells) : undefined;
    const after = cells?.length ? copy(cells) : undefined;
    if (after) this.scene.emberWetCells = after;
    else delete this.scene.emberWetCells;
    this._record({
      label: "edit-ember-wet-cells",
      change: { kind: "scene-meta", sceneIds: [sceneId] },
      undo: () => {
        const scene = this._sceneById(sceneId);
        if (before) scene.emberWetCells = copy(before); else delete scene.emberWetCells;
      },
      redo: () => {
        const scene = this._sceneById(sceneId);
        if (after) scene.emberWetCells = copy(after); else delete scene.emberWetCells;
      },
    });
    return true;
  }

  locateEntity(entityId) {
    const entity = this.scene.entities.find(item => item.id === entityId);
    if (!entity) return false;
    this.selectedId = entity.id;
    this.layer = "inspect";
    this.tool = "select";
    this.hover = { x: entity.x, y: entity.y };
    this.camera.x = entity.x + .5 - this.camera.cols / 2;
    this.camera.y = entity.y + .5 - this.camera.rows / 2;
    this._clampCamera();
    this.render();
    return true;
  }

  save() {
    try {
      validateWorld(this.world);
      this.callbacks.onSave?.(copy(this.world));
      this._message("世界已交给保存流程。", "success");
      return true;
    } catch (error) {
      this._message(error.message, "error");
      return false;
    }
  }

  play() {
    try {
      validateWorld(this.world);
      const playWorld = copy(this.world);
      this.callbacks.onPlay?.(playWorld);
      return playWorld;
    } catch (error) {
      this._message(error.message, "error");
      return null;
    }
  }

  exportWorld() {
    try {
      validateWorld(this.world);
      const exported = copy(this.world);
      const json = JSON.stringify(exported, null, 2);
      if (this.callbacks.onExport) {
        this.callbacks.onExport(exported);
      } else if (typeof document !== "undefined") {
        const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `${this.world.id || "world"}.json`;
        anchor.click();
        URL.revokeObjectURL(url);
      }
      this._message("世界数据已导出。", "success");
      return json;
    } catch (error) {
      this._message(error.message, "error");
      return null;
    }
  }

  importWorld(world) {
    try {
      validateWorld(world);
      this.callbacks.onImport?.(copy(world));
      this._message("导入数据已通过检查。", "success");
      return true;
    } catch (error) {
      this._message(error.message, "error");
      return false;
    }
  }

  render() {
    if (!this.root) return;
    const scene = this.scene;
    const selected = this._selectedEntity();
    const sceneOptions = this.world.scenes.map(item =>
      `<option value="${escapeHtml(item.id)}" ${item.id === scene.id ? "selected" : ""}>${escapeHtml(item.name)}</option>`
    ).join("");
    const terrainButtons = Object.entries(TERRAIN).map(([kind, item]) =>
      `<button class="asset-chip ${this.layer === "terrain" && this.terrain === kind ? "is-active" : ""}" data-brush="${kind}" title="${escapeHtml(item.label)}"><i style="--swatch:${item.color}"></i><span>${escapeHtml(item.label)}</span></button>`
    ).join("");
    const entityButtons = Object.entries(ENTITIES).map(([kind, item]) =>
      `<button class="asset-chip ${this.layer === "entities" && this.entityKind === kind ? "is-active" : ""}" data-brush="${kind}" title="${escapeHtml(item.label)}"><i style="--swatch:${item.color}"></i><span>${escapeHtml(item.label)}</span></button>`
    ).join("");

    this.root.innerHTML = `
      <div class="editor-toolbar" aria-label="世界编辑工具">
        <label>地图<select data-field="scene">${sceneOptions}</select></label>
        <button data-action="add-scene">＋ 新地图</button>
        <label>层级<select data-field="layer">
          <option value="terrain" ${this.layer === "terrain" ? "selected" : ""}>地形</option>
          <option value="entities" ${this.layer === "entities" ? "selected" : ""}>物件</option>
          <option value="inspect" ${this.layer === "inspect" ? "selected" : ""}>选择</option>
        </select></label>
        <label>工具<select data-field="tool">
          <option value="paint" ${this.tool === "paint" ? "selected" : ""}>绘制地形</option>
          <option value="place" ${this.tool === "place" ? "selected" : ""}>放置物件</option>
          <option value="erase" ${this.tool === "erase" ? "selected" : ""}>擦除</option>
          <option value="select" ${this.tool === "select" ? "selected" : ""}>选择物件</option>
        </select></label>
        <label>笔刷<select data-field="brush-size">
          ${[1,2,3,5].map(size => `<option value="${size}" ${size === this.brushSize ? "selected" : ""}>${size} × ${size}</option>`).join("")}
        </select></label>
        <button data-action="undo" ${this.undoStack.length ? "" : "disabled"}>↶ 撤销</button>
        <button data-action="redo" ${this.redoStack.length ? "" : "disabled"}>↷ 重做</button>
        <button data-action="toggle-grid" aria-pressed="${this.grid}">${this.grid ? "▦ 网格开" : "□ 网格关"}</button>
        <button data-action="set-start" class="${this.pickingStart ? "is-active" : ""}" aria-pressed="${this.pickingStart}">${this.pickingStart ? "◎ 点击地图格…" : "◎ 设出生点"}</button>
        <span class="editor-spacer"></span>
        <button data-action="export">导出</button>
        <button data-action="import">导入</button>
        <input type="file" accept="application/json,.json" data-field="import-file" hidden>
      </div>
      ${this._newSceneHtml()}
      ${this._atlasHtml()}
      <div class="editor-body">
        <aside class="editor-assets">
          <div class="editor-tabs">
            <button data-action="assets-terrain" class="${this.layer === "terrain" ? "is-active" : ""}">地形</button>
            <button data-action="assets-entities" class="${this.layer === "entities" ? "is-active" : ""}">物件</button>
          </div>
          <div class="asset-list">${this.layer === "terrain" ? terrainButtons : entityButtons}</div>
        </aside>
        <section class="editor-help">
          <div class="pan-pad" aria-label="移动编辑视口">
            <button data-pan="0,-1">↑</button>
            <button data-pan="-1,0">←</button><span>移动</span><button data-pan="1,0">→</button>
            <button data-pan="0,1">↓</button>
          </div>
          <p><b>${escapeHtml(scene.name)}</b> · ${scene.width} × ${scene.height} 格<br>右键临时擦除</p>
        </section>
        <aside class="editor-inspector">
          ${this._inspectorHtml(selected)}
        </aside>
      </div>`;
  }

  _newSceneHtml() {
    if (!this.newSceneFormOpen) return "";
    return `<section class="scene-create-panel"><label>名称<input data-field="new-scene-name" value="${escapeHtml(this.newSceneDraft.name)}" placeholder="例如：藏经阁"></label><label>宽<input type="number" min="1" max="256" data-field="new-scene-width" value="${this.newSceneDraft.width}"></label><label>高<input type="number" min="1" max="256" data-field="new-scene-height" value="${this.newSceneDraft.height}"></label><label>类型<select data-field="new-scene-theme"><option value="indoor" ${this.newSceneDraft.theme === "indoor" ? "selected" : ""}>独立室内</option><option value="ruin" ${this.newSceneDraft.theme === "ruin" ? "selected" : ""}>洞府/遗墟</option><option value="outdoor" ${this.newSceneDraft.theme === "outdoor" ? "selected" : ""}>独立室外</option></select></label><div class="scene-create-actions"><button data-action="cancel-new-scene">取消</button><button data-action="create-new-scene" class="primary">创建关卡</button></div></section>`;
  }

  _atlasHtml() {
    const atlas = this.world.atlas;
    const capacity = atlas ? atlas.width * atlas.height : 20;
    const summary = atlas ? `地表分区 · ${capacity} 区` : "地表分区 · 未配置";
    if (!this.atlasOpen) return `<section class="atlas-panel is-collapsed"><button data-action="toggle-atlas" aria-expanded="false">▦ ${summary}<span>展开</span></button></section>`;
    if (!atlas) return `<section class="atlas-panel"><header><button data-action="toggle-atlas" aria-expanded="true">▦ ${summary}<span>收起</span></button></header><div class="atlas-setup"><p>将当前地图设为 5 × 4 地表中心；独立室内不会登记进图志。</p><button data-action="configure-atlas" class="primary">关联当前地图</button></div></section>`;

    const cells = new Map(atlas.cells.map(cell => [`${cell.x},${cell.y}`, cell]));
    const slots = [];
    for (let y = 0; y < atlas.height; y++) for (let x = 0; x < atlas.width; x++) {
      const cell = cells.get(`${x},${y}`);
      const scene = cell && this._sceneById(cell.sceneId);
      const selected = cell ? cell.sceneId === this.scene.id : this.atlasSlot?.x === x && this.atlasSlot?.y === y;
      slots.push(`<button class="atlas-cell ${cell ? "is-filled" : "is-empty"} ${selected ? "is-selected" : ""}" data-atlas-x="${x}" data-atlas-y="${y}" style="--biome:${cell ? BIOMES[cell.biome].color : "transparent"}" title="${cell ? escapeHtml(scene.name) : `空位 ${x},${y}`}"><i></i><b>${cell ? escapeHtml(scene.name) : "+"}</b><small>${cell ? escapeHtml(BIOMES[cell.biome].label) : `${x},${y}`}</small></button>`);
    }
    const currentCell = atlas.cells.find(cell => cell.sceneId === this.scene.id);
    const slotCell = this.atlasSlot && atlas.cells.find(cell => cell.x === this.atlasSlot.x && cell.y === this.atlasSlot.y);
    const selectedEmpty = this.atlasSlot && !atlas.cells.some(cell => cell.x === this.atlasSlot.x && cell.y === this.atlasSlot.y);
    const chosenCell = selectedEmpty ? null : (slotCell || currentCell);
    const biomeOptions = selected => Object.entries(BIOMES).map(([id,item]) => `<option value="${id}" ${id === selected ? "selected" : ""}>${escapeHtml(item.label)}</option>`).join("");
    const atlasIds = new Set(atlas.cells.map(cell => cell.sceneId));
    const interiors = this.world.scenes.filter(scene => !atlasIds.has(scene.id));
    return `<section class="atlas-panel">
      <header><button data-action="toggle-atlas" aria-expanded="true">▦ ${summary}<span>收起</span></button><div class="atlas-size"><button data-action="atlas-add-column" ${atlas.width >= 32 ? "disabled" : ""}>＋列</button><button data-action="atlas-add-row" ${atlas.height >= 32 ? "disabled" : ""}>＋行</button></div></header>
      <div class="atlas-workspace">
        <div class="atlas-grid" style="--atlas-cols:${atlas.width}">${slots.join("")}</div>
        <div class="atlas-detail">
          ${chosenCell ? `<label>分区名称<input data-field="atlas-name" value="${escapeHtml(this._sceneById(chosenCell.sceneId).name)}"></label><label>地貌<select data-field="atlas-biome">${biomeOptions(chosenCell.biome)}</select></label>` : selectedEmpty ? `<p>空位 (${this.atlasSlot.x}, ${this.atlasSlot.y})</p><label>新区域名称<input data-field="atlas-new-name" value="${escapeHtml(this.atlasNewName)}" placeholder="新地表 ${this.world.atlas.cells.length + 1}"></label><label>新区域地貌<select data-field="atlas-new-biome">${biomeOptions(this.atlasNewBiome)}</select></label><div class="atlas-actions"><button data-action="cancel-atlas-slot">取消</button><button data-action="expand-surface" class="primary">在此扩建地表</button></div>` : `<p>选择地表格以切换，或选择空位扩建。</p>`}
          <div class="atlas-jump"><label>独立室内<select data-field="interior-scene"><option value="">快速切换…</option>${interiors.map(scene => `<option value="${escapeHtml(scene.id)}" ${scene.id === this.scene.id ? "selected" : ""}>${escapeHtml(scene.name)}</option>`).join("")}</select></label>${!currentCell && this.lastSurfaceSceneId ? `<button data-action="return-surface">返回地表</button>` : ""}</div>
        </div>
      </div>
    </section>`;
  }

  _inspectorHtml(entity) {
    const interactive = item => Boolean(item.name || item.lines?.length || item.target || item.link || item.note || ENTITIES[item.kind]?.verb);
    const sorted = [...this.scene.entities].sort((a, b) =>
      Number(interactive(b)) - Number(interactive(a)) ||
      Number(Boolean(b.name)) - Number(Boolean(a.name)) ||
      String(a.name || ENTITIES[a.kind]?.label || a.id).localeCompare(String(b.name || ENTITIES[b.kind]?.label || b.id), "zh-CN")
    );
    const picker = `<label class="entity-picker">定位物件<select data-field="entity-picker"><option value="">选择当前地图实体…</option>${sorted.map(item => `<option value="${escapeHtml(item.id)}" ${entity?.id === item.id ? "selected" : ""}>${interactive(item) ? "◆" : "·"} ${escapeHtml(item.name || ENTITIES[item.kind]?.label || item.id)} · ${escapeHtml(item.id)}</option>`).join("")}</select></label>`;
    if (!entity) {
      return `<h3>属性</h3>${picker}<p class="empty-state">选择地图中的物件后，可编辑名称、对话与连接。</p>`;
    }
    const linkTargets = this.scene.entities.filter(item =>
      item.id !== entity.id && (entity.kind === "gate" ? item.kind === "plate" : ["plate", "book"].includes(item.kind))
    );
    const canLink = ["gate", "bell"].includes(entity.kind);
    const hasTarget = entity.target || ["house", "cottage", "shrine", "exit"].includes(entity.kind);
    const rewardChests = this.scene.entities.filter(item => item.kind === "chest");
    const emberGoals = this.scene.entities.filter(item => item.kind === "brazier" && item.ember?.role === "goal");
    const emberRole = entity.ember?.role || "";
    const wetCells = (this.scene.emberWetCells || []).map(cell => cell.join(",")).join("\n");
    return `
      <h3>${escapeHtml(ENTITIES[entity.kind]?.label || entity.kind)}</h3>
      ${picker}
      <p class="entity-id">${escapeHtml(entity.id)} · (${entity.x}, ${entity.y})</p>
      ${tideInspector(this.scene,entity,this.tideChannel)}
      ${entity.kind==="sluice" ? `<label>初始闸位<select data-inspect="initialOpen"><option value="no">闭闸</option><option value="yes" ${entity.initialOpen?"selected":""}>开闸</option></select></label>` : ""}
      <label>名称<input data-inspect="name" value="${escapeHtml(entity.name || "")}" placeholder="可选名称"></label>
      ${entity.kind === "crystal" ? `<label>修炼用途<select data-inspect="altar"><option value="no">参悟灵晶</option><option value="yes" ${entity.altar ? "selected" : ""}>突破灵台</option></select></label><label>天镜机关<select data-inspect="dial"><option value="no">普通灵晶</option><option value="yes" ${entity.dial ? "selected" : ""}>可转四向天镜</option></select></label>${entity.dial ? `<label>初始朝向<select data-inspect="bearing">${["北","东","南","西"].map((label,index)=>`<option value="${index}" ${index === (entity.bearing || 0) ? "selected" : ""}>${index} · ${label}</option>`).join("")}</select></label>` : ""}` : ""}
      ${entity.kind === "crate" ? `<label>机关外观<select data-inspect="stone"><option value="no">木箱</option><option value="yes" ${entity.stone ? "selected" : ""}>镇脉石</option></select></label>` : ""}
      ${entity.kind === "brazier" ? `<fieldset><legend>青焰接力</legend><label>灯盏职责<select data-inspect="ember-role"><option value="">普通传火盏</option>${[["source","源火"],["relay","中继灯"],["goal","终灯"]].map(([value,label])=>`<option value="${value}" ${emberRole===value?"selected":""}>${label}</option>`).join("")}</select></label>${["source","relay"].includes(emberRole)?`<label>护持步数<input type="number" min="1" max="999" data-inspect="ember-capacity" value="${entity.ember.capacity ?? 8}"></label>`:""}${emberRole==="goal"?`<label>解封奖励匣<select data-inspect="ember-reward"><option value="">选择储物匣…</option>${rewardChests.map(item=>`<option value="${escapeHtml(item.id)}" ${entity.ember.rewardId===item.id?"selected":""}>${escapeHtml(item.name||item.id)}</option>`).join("")}</select></label>`:""}<label>全图湿地熄火格<textarea data-inspect="ember-wet-cells" rows="3" placeholder="每行 x,y，例如 12,17">${escapeHtml(wetCells)}</textarea></label><small class="field-help">步数按成功进入新格扣减；水面与这里列出的可通行湿格立即熄火。</small></fieldset>` : ""}
      ${entity.kind === "chest" ? `<fieldset><legend>储物匣奖励</legend><div class="field-pair"><label>回春丹<input type="number" min="0" max="9999" data-inspect="reward-potion" value="${entity.reward?.potion ?? (entity.reward ? 0 : 1)}"></label><label>灵石<input type="number" min="0" max="9999" data-inspect="reward-coins" value="${entity.reward?.coins ?? (entity.reward ? 0 : 3)}"></label></div><label>纪念物<input data-inspect="reward-relic" value="${escapeHtml(entity.reward?.relic || "")}" placeholder="例如：苍筠火镰"></label><label>借火终灯<select data-inspect="ember-requires"><option value="">不受借火封印</option>${emberGoals.map(item=>`<option value="${escapeHtml(item.id)}" ${entity.ember?.requires===item.id?"selected":""}>${escapeHtml(item.name||item.id)}</option>`).join("")}</select></label><label>传闻标题<input data-inspect="rumor-title" value="${escapeHtml(entity.rumor?.title||"")}" placeholder="例如：竹海借火"></label><label>传闻线索<textarea data-inspect="rumor-clue" rows="2">${escapeHtml(entity.rumor?.clue||"")}</textarea></label></fieldset>` : ""}
      <label>对话（每行一句）<textarea data-inspect="lines" rows="4">${escapeHtml((entity.lines || []).join("\n"))}</textarea></label>
      <label>音色文本<input data-inspect="note" value="${escapeHtml(entity.note || "")}" placeholder="例如：叮（留空则不可发声）"></label>
      <label>谜题提示<textarea data-inspect="clue" rows="2" placeholder="可选中文提示">${escapeHtml(entity.clue || "")}</textarea></label>
      ${entity.kind === "bell" ? `<label>旋律顺序<input data-inspect="melody" value="${escapeHtml((entity.melody || []).join(", "))}" placeholder="发声物件 ID，以逗号分隔"></label>` : ""}
      ${entity.kind === "bell" ? `<fieldset><legend>远方结印条件</legend><label>守阵云狐<input data-inspect="guardians" value="${escapeHtml((entity.guardians || []).join(", "))}" placeholder="同图实体 ID，逗号分隔"></label><label>天镜朝向<textarea data-inspect="alignments" rows="2" placeholder="每行 镜ID:朝向，例如 sky-mirror:1">${escapeHtml((entity.alignments || []).map(item=>`${item.id}:${item.bearing}`).join("\n"))}</textarea></label><label>异区碑记<textarea data-inspect="waymarks" rows="2" placeholder="每行 地图ID/碑ID，例如 coast/tide-stele">${escapeHtml((entity.waymarks || []).map(item=>`${item.sceneId}/${item.id}`).join("\n"))}</textarea></label><small class="field-help">朝向 0北、1东、2南、3西；格式错误不会写入草稿。</small></fieldset>` : ""}
      ${canLink ? `<label>机关连接<select data-inspect="link"><option value="">未连接</option>${linkTargets.map(item => `<option value="${escapeHtml(item.id)}" ${entity.link === item.id ? "selected" : ""}>${escapeHtml(item.name || item.id)} (${ENTITIES[item.kind].label})</option>`).join("")}</select></label>` : ""}
      ${hasTarget ? `<fieldset><legend>传送目标</legend>
        <label>地图<select data-inspect="target-scene">${this.world.scenes.map(item => `<option value="${escapeHtml(item.id)}" ${entity.target?.sceneId === item.id ? "selected" : ""}>${escapeHtml(item.name)}</option>`).join("")}</select></label>
        <div class="field-pair"><label>X<input type="number" data-inspect="target-x" value="${entity.target?.x ?? 0}"></label><label>Y<input type="number" data-inspect="target-y" value="${entity.target?.y ?? 0}"></label></div>
      </fieldset>` : ""}
      <button data-action="delete-selected" class="danger">删除此物件</button>`;
  }

  _handleClick(event) {
    const button = event.target.closest("button");
    if (!button) return;
    if(button.dataset.tideAction){
      const action=button.dataset.tideAction;
      if(action==="remove"){this.tidePicker=null;this._setTideChannel(null);return;}
      try{
        const config=readTideConfig(this.root);
        if(action==="pick"){this.tidePicker={config,first:null};this._message("点击潮道水域的第一个角，Esc 可取消。");}
        else if(action==="update"){const current=this.scene.tideworks?.channels.find(c=>c.id===this.tideChannel);if(current)this._setTideChannel({...config,cells:current.cells});}
      }catch(error){this._message(error.message,"error");}
      return;
    }
    if (button.dataset.atlasX != null) return void this.selectAtlasSlot(Number(button.dataset.atlasX), Number(button.dataset.atlasY));
    if (button.dataset.brush) return void this.setBrush(button.dataset.brush);
    if (button.dataset.pan) {
      const [dx, dy] = button.dataset.pan.split(",").map(Number);
      this.pan(dx, dy);
      return;
    }
    const action = button.dataset.action;
    if (!action) return;
    if (action === "undo") this.undo();
    else if (action === "redo") this.redo();
    else if (action === "toggle-grid") { this.grid = !this.grid; this.render(); }
    else if (action === "assets-terrain") this.setLayer("terrain");
    else if (action === "assets-entities") this.setLayer("entities");
    else if (action === "set-start") this.pickStart();
    else if (action === "toggle-atlas") { this.atlasOpen = !this.atlasOpen; this.render(); }
    else if (action === "configure-atlas") this.configureAtlas();
    else if (action === "atlas-add-column") this.resizeAtlas(this.world.atlas.width + 1, this.world.atlas.height);
    else if (action === "atlas-add-row") this.resizeAtlas(this.world.atlas.width, this.world.atlas.height + 1);
    else if (action === "return-surface") this.chooseScene(this.lastSurfaceSceneId);
    else if (action === "cancel-atlas-slot") {
      const current = this.world.atlas.cells.find(cell => cell.sceneId === this.scene.id);
      this.atlasSlot = current ? { x: current.x, y: current.y } : null;
      this.render();
    }
    else if (action === "expand-surface") {
      const fallback = `新地表 ${this.world.atlas.cells.length + 1}`;
      if (this.expandSurface(this.atlasNewName.trim() || fallback)) this.atlasNewName = "";
    }
    else if (action === "add-scene") {
      this.newSceneFormOpen = true;
      this.newSceneDraft = { name: `新地图 ${this.world.scenes.length + 1}`, width: 24, height: 18, theme: "indoor" };
      this.render();
    }
    else if (action === "cancel-new-scene") { this.newSceneFormOpen = false; this.render(); }
    else if (action === "create-new-scene") {
      const draft = this.newSceneDraft;
      if (!draft.name.trim()) return void this._message("请填写新关卡名称。", "error");
      this.newSceneFormOpen = false;
      this.addScene(draft.name, { width: draft.width, height: draft.height, theme: draft.theme });
    }
    else if (action === "delete-selected") this._deleteSelected();
    else if (action === "save") this.save();
    else if (action === "play") this.play();
    else if (action === "export") this.exportWorld();
    else if (action === "import") this.root.querySelector('[data-field="import-file"]')?.click();
  }

  async _handleChange(event) {
    if(event.target.hasAttribute?.("data-tide-channel")){this.tideChannel=event.target.value;this.tidePicker=null;this.render();return;}
    if(event.target.dataset.inspect==="initialOpen"){this.updateSelected({initialOpen:event.target.value==="yes"});return;}
    const field = event.target.dataset.field;
    if (field === "scene") return void this.chooseScene(event.target.value);
    if (field === "layer") return void this.setLayer(event.target.value);
    if (field === "tool") return void this.setTool(event.target.value);
    if (field === "brush-size") { this.brushSize = Number(event.target.value); return; }
    if (field === "entity-picker") return void (event.target.value && this.locateEntity(event.target.value));
    if (field === "interior-scene") return void (event.target.value && this.chooseScene(event.target.value));
    if (field === "atlas-new-biome") { this.atlasNewBiome = event.target.value; this.render(); return; }
    if (field === "atlas-new-name") { this.atlasNewName = event.target.value; return; }
    if (field === "atlas-name") return void this.updateAtlasRegion({ name: event.target.value });
    if (field === "atlas-biome") return void this.updateAtlasRegion({ biome: event.target.value });
    if (field === "new-scene-name") { this.newSceneDraft.name = event.target.value; return; }
    if (field === "new-scene-width") { this.newSceneDraft.width = clamp(Math.trunc(Number(event.target.value) || 1), 1, 256); return; }
    if (field === "new-scene-height") { this.newSceneDraft.height = clamp(Math.trunc(Number(event.target.value) || 1), 1, 256); return; }
    if (field === "new-scene-theme") { this.newSceneDraft.theme = event.target.value; return; }
    if (field === "import-file") {
      const file = event.target.files?.[0];
      if (!file) return;
      try { this.importWorld(JSON.parse(await file.text())); }
      catch (error) { this._message(`无法读取导入文件：${error.message}`, "error"); }
      event.target.value = "";
      return;
    }
    const inspect = event.target.dataset.inspect;
    if (!inspect) return;
    const entity = this._selectedEntity();
    if (!entity) return;
    if (inspect === "name") this.updateSelected({ name: event.target.value.trim() || undefined });
    else if (inspect === "lines") this.updateSelected({
      lines: event.target.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean),
    });
    else if (inspect === "altar") this.updateSelected(event.target.value === "yes" ? { altar: true, dial: undefined, bearing: undefined } : { altar: undefined });
    else if (inspect === "stone") this.updateSelected({ stone: event.target.value === "yes" || undefined });
    else if (inspect === "dial") this.updateSelected(event.target.value === "yes" ? { dial: true, altar: undefined, bearing: entity.bearing ?? 0 } : { dial: undefined, bearing: undefined });
    else if (inspect === "bearing") this.updateSelected({ bearing: Number(event.target.value) });
    else if (inspect === "ember-role") {
      const role = event.target.value;
      if (!role) this.updateSelected({ ember: undefined });
      else if (role === "source" || role === "relay") this.updateSelected({ ember: { role, capacity: entity.ember?.capacity || 8 } });
      else {
        const fallback = this.scene.entities.find(item => item.kind === "chest")?.id || "reward-chest";
        this.updateSelected({ ember: { role:"goal", rewardId:entity.ember?.rewardId || fallback } });
      }
    }
    else if (inspect === "ember-capacity") {
      this.updateSelected({ ember: { ...entity.ember, capacity:clamp(Math.trunc(Number(event.target.value) || 1),1,999) } });
    }
    else if (inspect === "ember-reward") {
      this.updateSelected({ ember: { role:"goal", rewardId:event.target.value || "reward-chest" } });
    }
    else if (inspect === "ember-requires") {
      this.updateSelected({ ember:event.target.value ? { role:"reward", requires:event.target.value } : undefined });
    }
    else if (inspect === "ember-wet-cells") {
      const rows = event.target.value.split(/[\r\n;；]+/).map(row => row.trim()).filter(Boolean);
      const cells = rows.map(row => {
        const match = row.match(/^(\d+)\s*[,，]\s*(\d+)$/);
        return match ? [Number(match[1]),Number(match[2])] : null;
      });
      if (cells.some(cell => !cell || cell[0] >= this.scene.width || cell[1] >= this.scene.height)) {
        this._message("湿地格格式应为每行“x,y”，且坐标须在当前地图内。", "error");
      } else if (new Set(cells.map(cell=>cell.join(","))).size !== cells.length) {
        this._message("湿地格不能重复。", "error");
      } else this.updateEmberWetCells(cells);
    }
    else if (inspect === "reward-potion" || inspect === "reward-coins") {
      const reward = { ...(entity.reward || { potion: 1, coins: 3 }) };
      reward[inspect.slice(7)] = clamp(Math.trunc(Number(event.target.value) || 0), 0, 9999);
      this.updateSelected({ reward });
    }
    else if (inspect === "reward-relic") {
      const reward = { ...(entity.reward || { potion:1, coins:3 }) };
      const relic = event.target.value.trim();
      if (relic) reward.relic = relic; else delete reward.relic;
      this.updateSelected({ reward });
    }
    else if (inspect === "rumor-title" || inspect === "rumor-clue") {
      const rumor = { ...(entity.rumor || { title:"未命名传闻", clue:"待补线索" }) };
      rumor[inspect.slice(6)] = event.target.value.trim();
      this.updateSelected({ rumor:rumor.title && rumor.clue ? rumor : undefined });
    }
    else if (inspect === "note") this.updateSelected({ note: event.target.value.trim() || undefined });
    else if (inspect === "clue") this.updateSelected({ clue: event.target.value.trim() || undefined });
    else if (inspect === "melody") {
      const melody = event.target.value.split(/[,，\r\n]+/).map(id => id.trim()).filter(Boolean);
      this.updateSelected({ melody: melody.length ? melody : undefined });
    }
    else if (inspect === "guardians") {
      const guardians = event.target.value.split(/[,，\r\n]+/).map(id => id.trim()).filter(Boolean);
      this.updateSelected({ guardians: guardians.length ? guardians : undefined });
    }
    else if (inspect === "alignments") {
      const rows = event.target.value.split(/[\r\n,，]+/).map(row => row.trim()).filter(Boolean);
      const alignments = rows.map(row => {
        const match = row.match(/^([^:：]+)[:：]([0-3])$/);
        return match ? { id: match[1].trim(), bearing: Number(match[2]) } : null;
      });
      if (alignments.some(item => !item)) this._message("天镜朝向格式应为“镜ID:0-3”，每行一项。", "error");
      else this.updateSelected({ alignments: alignments.length ? alignments : undefined });
    }
    else if (inspect === "waymarks") {
      const rows = event.target.value.split(/[\r\n,，]+/).map(row => row.trim()).filter(Boolean);
      const waymarks = rows.map(row => {
        const match = row.match(/^([^/:：]+)[/:：]([^/:：]+)$/);
        return match ? { sceneId: match[1].trim(), id: match[2].trim() } : null;
      });
      if (waymarks.some(item => !item)) this._message("异区碑记格式应为“地图ID/碑ID”，每行一项。", "error");
      else this.updateSelected({ waymarks: waymarks.length ? waymarks : undefined });
    }
    else if (inspect === "link") this.updateSelected({ link: event.target.value || undefined });
    else if (inspect.startsWith("target-")) {
      const target = { ...(entity.target || { sceneId: this.scene.id, x: 0, y: 0 }) };
      if (inspect === "target-scene") target.sceneId = event.target.value;
      if (inspect === "target-x") target.x = Math.trunc(Number(event.target.value));
      if (inspect === "target-y") target.y = Math.trunc(Number(event.target.value));
      this.updateSelected({ target });
    }
  }

  _applyAt(cell, erase) {
    if (this.layer === "inspect" || this.tool === "select") {
      const entity = this._entityAt(cell);
      const next = entity?.id || null;
      const changed = this.selectedId !== next;
      this.selectedId = next;
      if (changed) this.render();
      return false;
    }
    if (this.layer === "terrain") {
      const terrain = erase
        ? (this.scene.theme === "indoor" && TERRAIN.floor ? "floor" : (TERRAIN.grass ? "grass" : firstKey(TERRAIN)))
        : this.terrain;
      let changed = false;
      const radius = Math.floor(this.brushSize / 2);
      for (let y = cell.y - radius; y < cell.y - radius + this.brushSize; y++) {
        for (let x = cell.x - radius; x < cell.x - radius + this.brushSize; x++) {
          if (inBounds(this.scene, x, y) && this.scene.tiles[y][x] !== terrain) {
            const before = this.scene.tiles[y][x];
            this.scene.tiles[y][x] = terrain;
            this._trackTile(x, y, before, terrain);
            changed = true;
          }
        }
      }
      return changed;
    }
    if (erase) {
      const entity = this._entityAt(cell);
      if (!entity) return false;
      this.scene.entities.splice(this.scene.entities.indexOf(entity), 1);
      if (this.selectedId === entity.id) this.selectedId = null;
      return true;
    }
    const duplicate = this.scene.entities.some(item =>
      item.x === cell.x && item.y === cell.y && item.kind === this.entityKind
    );
    if (duplicate) return false;
    const kind = this.entityKind;
    const entity = { id: this._nextEntityId(kind), kind, x: cell.x, y: cell.y };
    if (["npc", "sign", "book"].includes(kind)) {
      entity.name = ENTITIES[kind].label;
      entity.lines = [kind === "npc" ? "你好，旅行者。" : "这里还没有写下内容。"];
    }
    if (["house", "cottage", "shrine", "exit"].includes(kind)) {
      entity.target = { sceneId: this.scene.id, x: cell.x, y: cell.y };
    }
    this.scene.entities.push(entity);
    this.selectedId = entity.id;
    return true;
  }

  _finishGesture() {
    if (!this._pointerDown) return false;
    this._pointerDown = false;
    return this._commitGesture();
  }

  _setTideChannel(config){
    const sceneId=this.scene.id,before=this.scene.tideworks?copy(this.scene.tideworks):undefined;
    try{
      const after=reviseTideChannels(this.scene,this.tideChannel,config);
      const apply=value=>{const scene=this._sceneById(sceneId);if(value)scene.tideworks=copy(value);else delete scene.tideworks;};
      apply(after);this.tideChannel=config?.id||"";
      this._record({label:"edit-tide",change:{kind:"tide",sceneIds:[sceneId]},undo:()=>apply(before),redo:()=>apply(after)});
      this._message(config?"潮道已更新。":"潮道已移除。");
    }catch(error){this._message(error.message,"error");}
  }

  _beginGesture() {
    const type = this.layer === "terrain" && this.tool !== "select"
      ? "tiles"
      : this.layer === "entities" && this.tool !== "select" ? "entities" : "selection";
    this._gesture = {
      type,
      sceneId: this.scene.id,
      changed: false,
      tiles: type === "tiles" ? new Map() : null,
      beforeEntities: type === "entities" ? copy(this.scene.entities) : null,
    };
  }

  _trackTile(x, y, before, after) {
    if (this._gesture?.type !== "tiles") return;
    const key = `${x},${y}`;
    const known = this._gesture.tiles.get(key);
    this._gesture.tiles.set(key, { x, y, before: known?.before ?? before, after });
  }

  _commitGesture() {
    const gesture = this._gesture;
    this._gesture = null;
    if (!gesture?.changed) return false;
    if (gesture.type === "tiles") {
      const changes = [...gesture.tiles.values()].filter(change => change.before !== change.after);
      if (!changes.length) return false;
      this._record({
        label: "paint-tiles",
        change: { kind: "tiles", sceneIds: [gesture.sceneId], tileCount: changes.length },
        undo: () => this._applyTileChanges(gesture.sceneId, changes, "before"),
        redo: () => this._applyTileChanges(gesture.sceneId, changes, "after"),
      });
    } else if (gesture.type === "entities") {
      const afterEntities = copy(this._sceneById(gesture.sceneId).entities);
      this._record({
        label: "edit-entities",
        change: { kind: "entities", sceneIds: [gesture.sceneId] },
        undo: () => { this._sceneById(gesture.sceneId).entities = copy(gesture.beforeEntities); },
        redo: () => { this._sceneById(gesture.sceneId).entities = copy(afterEntities); },
      });
    }
    return true;
  }

  _record(entry) {
    this.undoStack.push(entry);
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack.length = 0;
    this._changed(null, entry.change);
  }

  _deleteSelected() {
    const entity = this._selectedEntity();
    if (!entity) return false;
    const sceneId = this.scene.id;
    const index = this.scene.entities.indexOf(entity);
    const snapshot = copy(entity);
    this.scene.entities.splice(index, 1);
    this.selectedId = null;
    this._record({
      label: "delete-entity",
      change: { kind: "entities", sceneIds: [sceneId] },
      undo: () => { this._sceneById(sceneId).entities.splice(index, 0, copy(snapshot)); },
      redo: () => {
        const entities = this._sceneById(sceneId).entities;
        const found = entities.findIndex(item => item.id === snapshot.id);
        if (found >= 0) entities.splice(found, 1);
      },
    });
    return true;
  }

  _sceneById(sceneId) {
    return this.world.scenes.find(scene => scene.id === sceneId);
  }

  _replaceEntity(sceneId, entityId, snapshot) {
    const scene = this._sceneById(sceneId);
    const index = scene.entities.findIndex(entity => entity.id === entityId);
    if (index >= 0) scene.entities[index] = copy(snapshot);
  }

  _applyTileChanges(sceneId, changes, key) {
    const scene = this._sceneById(sceneId);
    for (const change of changes) scene.tiles[change.y][change.x] = change[key];
  }

  _selectedEntity() {
    return this.selectedId ? this.scene.entities.find(entity => entity.id === this.selectedId) || null : null;
  }

  _entityAt(cell) {
    return [...this.scene.entities].reverse().find(entity => entity.x === cell.x && entity.y === cell.y) || null;
  }

  _nextEntityId(kind) {
    const used = new Set(this.world.scenes.flatMap(scene => scene.entities.map(entity => entity.id)));
    for (let index = 1; ; index++) {
      const id = `${kind}-${index}`;
      if (!used.has(id)) return id;
    }
  }

  _restoreSceneAfterHistory() {
    if (!this.world.scenes.some(scene => scene.id === this.sceneId)) this.sceneId = this.world.start.sceneId;
    if (!this._selectedEntity()) this.selectedId = null;
    this._clampCamera();
  }

  _clampCamera() {
    const scene = this.scene;
    this.camera.x = clamp(this.camera.x, 0, Math.max(0, scene.width - this.camera.cols));
    this.camera.y = clamp(this.camera.y, 0, Math.max(0, scene.height - this.camera.rows));
  }

  _changed(message, change = { kind: "world", sceneIds: [this.scene.id], worldMeta: true }) {
    this.callbacks.onChange?.(this.world, change);
    if (message) this._message(message, "info");
    this.render();
  }

  _message(message, level = "info") {
    this.callbacks.onMessage?.(message, level);
  }
}

