const ROLES = new Set(["source", "relay", "goal", "reward"]);
const DEFAULT_CAPACITY = 8;

const isId = value => typeof value === "string" && value.length > 0 && value.length <= 128;
const fail = message => { throw new Error(message); };
const event = (type, text, remember = false) => ({ type, text, ...(remember ? { remember: true } : {}) });

function emberActors(actors) {
  return actors.filter(actor => actor?.ember && ROLES.has(actor.ember.role));
}

/**
 * Validate the self-contained ember-trail part of one scene.
 * Draft validation checks shapes; strict validation also resolves references
 * and requires a playable source -> goal -> reward chain.
 */
export function validateEmberScene(scene, strict = true) {
  const configured = scene?.entities?.some(entity => entity.ember) || scene?.emberWetCells != null;
  if (!configured) return scene;
  if (!scene || !Number.isInteger(scene.width) || !Number.isInteger(scene.height) || !Array.isArray(scene.entities)) {
    fail("借火试炼：地图结构无效。");
  }

  const where = `${scene.name || scene.id || "未命名地图"}：借火试炼`;
  const byId = new Map(scene.entities.map(entity => [entity.id, entity]));
  const wet = scene.emberWetCells ?? [];
  if (!Array.isArray(wet)) fail(`${where}的湿地格列表无效。`);
  const wetKeys = new Set();
  for (const cell of wet) {
    if (!Array.isArray(cell) || cell.length !== 2 || !cell.every(Number.isInteger) ||
        cell[0] < 0 || cell[1] < 0 || cell[0] >= scene.width || cell[1] >= scene.height) {
      fail(`${where}包含越界湿地格。`);
    }
    const key = cell.join(",");
    if (wetKeys.has(key)) fail(`${where}包含重复湿地格。`);
    wetKeys.add(key);
  }

  const counts = { source: 0, relay: 0, goal: 0, reward: 0 };
  for (const entity of scene.entities) {
    if (entity.ember == null) continue;
    const config = entity.ember;
    if (!config || typeof config !== "object" || Array.isArray(config) || !ROLES.has(config.role)) {
      fail(`${where} / ${entity.id} 的火种配置无效。`);
    }
    counts[config.role]++;
    if (config.role === "reward") {
      if (entity.kind !== "chest" || !isId(config.requires)) fail(`${where} / ${entity.id} 的奖励匣配置无效。`);
    } else {
      if (entity.kind !== "brazier") fail(`${where} / ${entity.id} 必须是传火盏。`);
      if (config.role === "source" || config.role === "relay") {
        if (!Number.isInteger(config.capacity) || config.capacity < 1 || config.capacity > 999) {
          fail(`${where} / ${entity.id} 的火种步数须为 1 至 999。`);
        }
      } else if (!isId(config.rewardId)) {
        fail(`${where} / ${entity.id} 缺少奖励匣引用。`);
      }
    }
  }

  if (strict) {
    if (!counts.source || !counts.goal || !counts.reward) fail(`${where}必须包含源火、终灯和奖励匣。`);
    for (const entity of emberActors(scene.entities)) {
      const config = entity.ember;
      if (config.role === "goal") {
        const reward = byId.get(config.rewardId);
        if (reward?.kind !== "chest" || reward.ember?.role !== "reward" || reward.ember.requires !== entity.id) {
          fail(`${where} / ${entity.id} 的奖励匣引用无效。`);
        }
      }
      if (config.role === "reward") {
        const goal = byId.get(config.requires);
        if (goal?.kind !== "brazier" || goal.ember?.role !== "goal" || goal.ember.rewardId !== entity.id) {
          fail(`${where} / ${entity.id} 的终灯引用无效。`);
        }
      }
    }
  }
  return scene;
}

/**
 * Scene-local ember state. `actors` must be the runtime entity array: relay and
 * goal `lit`, and reward `open`, are intentionally mutated for the normal
 * entity-delta save path. Carried flame is transient and never serialized.
 */
export function createEmberSystem(scene, actors) {
  const configured = emberActors(actors || []);
  if (!configured.length && !scene?.emberWetCells?.length) return null;
  validateEmberScene({ ...scene, entities: actors }, true);

  const byId = new Map(actors.map(actor => [actor.id, actor]));
  const wet = new Set((scene.emberWetCells || []).map(cell => cell.join(",")));
  let carried = null;

  const nameOf = actor => actor.name || actor.id;
  const extinguish = text => {
    if (!carried) return [];
    carried = null;
    return [event("message", text)];
  };
  const lightFrom = actor => {
    const max = actor.ember.capacity || DEFAULT_CAPACITY;
    carried = { remaining: max, max, sourceId: actor.id };
  };

  function interact(actor) {
    const live = actor && byId.get(actor.id);
    const config = live?.ember;
    if (!config || !ROLES.has(config.role)) return { handled: false, events: [] };

    if (config.role === "source") {
      live.lit = true;
      lightFrom(live);
      return { handled: true, events: [event("chime", `从${nameOf(live)}分取青焰，可护持 ${carried.max} 步。`)] };
    }

    if (config.role === "relay") {
      const firstLight = !live.lit;
      if (!live.lit && !carried) {
        return { handled: true, events: [event("message", `${nameOf(live)}尚未点亮，需从上游护送青焰。`)] };
      }
      live.lit = true;
      lightFrom(live);
      return {
        handled: true,
        events: [event("chime", firstLight
          ? `${nameOf(live)}接住青焰，火种恢复至 ${carried.max} 步。`
          : `从已点亮的${nameOf(live)}续取青焰，火种恢复至 ${carried.max} 步。`, firstLight)],
      };
    }

    if (config.role === "goal") {
      if (live.lit) return { handled: true, events: [event("message", `${nameOf(live)}青光长明，旁侧封印已经解开。`)] };
      if (!carried) return { handled: true, events: [event("message", `${nameOf(live)}只余冷灰，需将青焰护送至此。`)] };
      live.lit = true;
      carried = null;
      return { handled: true, events: [event("chime", `${nameOf(live)}骤然明亮，竹根下的封印随之退去。`, true)] };
    }

    const goal = byId.get(config.requires);
    if (!goal?.lit) return { handled: true, events: [event("message", `${nameOf(live)}仍被青竹封印护住。`)] };
    if (live.open) return { handled: true, events: [event("message", `${nameOf(live)}已经取空。`)] };
    live.open = true;
    return {
      handled: true,
      events: [event("pickup", `打开${nameOf(live)}，取得前人留下的修行物资。`, true)],
      reward: { ...(live.reward || {}) },
    };
  }

  function step({ x, y, tile } = {}) {
    if (!carried) return [];
    if (tile === "water" || wet.has(`${x},${y}`)) {
      return extinguish("湿气扑灭了随身青焰；可回源火或已点亮的中继灯重新取火。");
    }
    carried.remaining--;
    if (carried.remaining <= 0) return extinguish("青焰的护持步数耗尽了；可从最近的已点亮中继灯续取。");
    return [];
  }

  function leave() { carried = null; }

  function snapshot() {
    const relays = configured.filter(actor => actor.ember.role === "relay" && actor.lit).map(actor => actor.id);
    const goals = configured.filter(actor => actor.ember.role === "goal" && actor.lit).map(actor => actor.id);
    return {
      carriedFlame: carried ? { ...carried } : null,
      litRelayIds: relays,
      litGoalIds: goals,
    };
  }

  return { interact, step, leave, snapshot };
}
