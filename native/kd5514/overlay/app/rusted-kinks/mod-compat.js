// SPDX-License-Identifier: MIT
// KD Legacy Compat for KD 5.5.14. Runs inside the game page, with no host access.
(() => {
 'use strict';
 const root = globalThis;
 if (root.RKModCompat) return;

 // Move only image resources and atlas manifests ahead of the scripts in
 // their own archive. Preserve script order, translations and mod priority.
 function order(files) {
   const media = [], rest = [];
   for (const file of files)
     (/\.(?:png|jpe?g|gif|webp|avif)$/i.test(file) || /^TextureAtlas[\\/].+\.json$/i.test(file)
       ? media : rest).push(file);
   return media.concat(rest);
 }
 root.RKModCompat = {order, install: start};

 function start() {
  if (root.KDLegacyCompat || typeof KDModelDresses === 'undefined') return;
  const status = {aliases: [], rika: false, sheets: 0, frames: 0, masks: 0, icons: 0, errors: []};
  const api = {version: '0.1.1', bundled: true, status, ready: Promise.resolve(status)};
  Object.defineProperty(root, 'KDLegacyCompat', {value: api, configurable: true});
  function alias(name, value, target = root) {
    if (name in target || !Object.isExtensible(target)) return;
    Object.defineProperty(target, name, {value, configurable: true, writable: true});
    status.aliases.push(name);
  }

  // Old avatar items and modern model layers can use the same dress name.
  // An alias to KDModelDresses would overwrite Rika's new definitions.
  if (typeof KinkyDungeonDresses === 'undefined') alias('KinkyDungeonDresses', Object.create(null));

  // Keep the same source fields as KD's built-in conversions. Look up the
  // current implementation at call time so later mod hooks still run.
  if (typeof KinkyDungeonChangeMana === 'undefined' && typeof KDChangeMana === 'function')
    alias('KinkyDungeonChangeMana', (...args) => KDChangeMana('', '', '', ...args));
  if (typeof KinkyDungeonChangeWill === 'undefined' && typeof KDChangeWill === 'function')
    alias('KinkyDungeonChangeWill', (...args) => KDChangeWill('', '', '', ...args));
  if (typeof KinkyDungeonChangeStamina === 'undefined' && typeof KDChangeStamina === 'function')
    alias('KinkyDungeonChangeStamina', (...args) => KDChangeStamina('', '', '', ...args));
  if (typeof KinkyDungeonChangeCharge === 'undefined' && typeof KDChangeCharge === 'function')
    alias('KinkyDungeonChangeCharge', (...args) => KDChangeCharge('', '', '', ...args));
  if (typeof KinkyDungeonChangeDesire === 'undefined' && typeof KDChangeDesire === 'function')
    alias('KinkyDungeonChangeDesire', (...args) => KDChangeDesire('', '', '', ...args));
  if (typeof KinkyDungeonChangeDistraction === 'undefined' && typeof KDChangeDistraction === 'function')
    alias('KinkyDungeonChangeDistraction', (...args) => KDChangeDistraction('', '', '', ...args));
  if (typeof KDChangeBalance === 'undefined' && typeof KDChangeBalanceSrc === 'function')
    alias('KDChangeBalance', (...args) => KDChangeBalanceSrc('', '', '', ...args));
  if (typeof KDSetNPCLocation === 'undefined' && typeof KDMovePersistentNPC === 'function')
    alias('KDSetNPCLocation', (...args) => KDMovePersistentNPC(...args));
  if (typeof KinkyDungeonCanPickStat === 'undefined' && typeof KDCanPickPerk === 'function')
    alias('KinkyDungeonCanPickStat', (...args) => KDCanPickPerk(...args));
  if (typeof KinkyDungeonHiddenFactions !== 'undefined' && typeof KinkyDungeonHiddenFactionsPush === 'function')
    alias('push', (...items) => {
      for (const item of items) KinkyDungeonHiddenFactionsPush(item);
      return KinkyDungeonHiddenFactions.size;
    }, KinkyDungeonHiddenFactions);


  status.rika = KDModLoadOrder.some(entry => {
    const info = KDModInfo[entry.name];
    return info?.modname === "Rika's Custom Restraints" &&
      ['1.7', '1.7.1'].includes(String(info.modbuild));
  });
  if (status.rika) KDAddEvent(KDEventMapGeneric, 'afterModSettingsLoad', 'RKLegacyModels', () => {
    delete KDEventMapGeneric.afterModSettingsLoad.RKLegacyModels;
    // LockingHeels was a legacy avatar asset. KD now draws Model and Filters.
    if (typeof KinkyDungeonRestraints !== 'undefined' && typeof ModelDefs !== 'undefined'
        && ModelDefs) {
      // Use existing portrait layers for older entries that shipped only a
      // legacy avatar asset. Leave custom models and invisible items alone.
      const models = new Map([
        ['RikaRopeHarness2','RopeHarness'], ['RikaManacles','ShacklesWrists'],
        ['RikaWrappedBlanket','SleepsackJacket'], ['RikaWrapShoulder','WrapArms'],
        ['RikaClothGagOTN','ClothOTN'],
        ['RikaMagicWoodenArmCuffs','ShacklesWrists'], ['RikaMagicWoodenArmCuffsChain','ShacklesArms'],
        ['RikaMagicWoodenArmCuffsStong','ShacklesWrists'], ['RikaMagicWoodenLegCuffs','ShacklesThigh'],
        ['RikaMagicWoodenAnkleCuffs','ShacklesAnkles'], ['RikaMagicWoodenAnkleCuffsStong','ShacklesAnkles'],
        ['RikaMagicWoodenBarLink','SteelSpreader'], ['RikaMagicWoodenBra','ChastityBra'],
        ['RikaMagicWoodenBelt','SteelChastityBelt_Padlock'], ['RikaMagicWoodenCollar','SteelCollarRunes'],
        ['RikaMagicWoodenBlindfold','FullVisorRim']
      ]);
      status.models = [];
      for (const r of KinkyDungeonRestraints) {
        const typo = r.name === 'RikaRopeHogtie' && r.Model === 'RopeBoxTie3' && !ModelDefs[r.Model];
        const name = typo ? 'RopeBoxtie3' : !r.Model && r.Asset && models.get(r.name);
        if (name && ModelDefs[name]) {
          r.Model = name;
          status.models.push(r.name);
        }
      }
      const heels = KinkyDungeonRestraints.find(r => r.name === 'RikaHeels');
      if (heels?.Asset === 'LockingHeels' && !heels.Model && ModelDefs.BalletHeelsRestraint) {
        heels.Model = 'BalletHeelsRestraint';
        const red = {gamma: 1, saturation: 0.1, contrast: 1, brightness: 0.8,
          red: 2.8, green: 0.32, blue: 0.32, alpha: 1};
        heels.Filters ??= {Shoe: red, Laces: {...red}, Sole: {...red, brightness: 0.45}};
      }
    }
  });

  const assets = PIXI.Assets, stock = assets.load;
  const pending = new Map(), known = new Map(), aliases = new Map();
  const images = /\.(?:png|jpe?g|gif|webp|avif)$/i;
  const clean = path => path.replaceAll('\\', '/').replace(/^\.\//, '').split(/[?#]/,1)[0];
  function lookup(path) {
    if (typeof path !== 'string') return;
    if (/^(?:blob|rkasset):/.test(path) || path.includes('/__rk_assets__/')) {
      if (!known.has(path)) {
        for (const [key,value] of Object.entries(KDModFiles))
          if (key.startsWith(KinkyDungeonRootDirectory) && value) known.set(value,key);
      }
      const key = known.get(path);
      if (key && KDModFiles[key] === path) return key;
      return;
    }
    const n = clean(aliases.get(path) || path);
    const key = KinkyDungeonRootDirectory + n;
    if (Object.hasOwn(KDModFiles,key) && KDModFiles[key]) return key;
    if (Object.hasOwn(KDModFiles,n) && KDModFiles[n]) return n;
  }
  function remember(name,value) {
    if (name && (!assets.cache.has(name) || assets.cache.get(name) !== value)) assets.cache.set(name,value);
  }
  function registered(name) {
    // KD registers both a mod path and a resolved URL. Always use the same
    // cache key, even with older file-based archive streams on native DX11.
    return lookup(name) || (assets.resolver?.hasKey?.(name) && lookup(assets.resolver.resolve(name)?.src));
  }
  // Texture.from, Sprite.from and Texture.fromURL are also public entry
  // points. Resolve registered ZIP images before the native image loader
  // treats a mod-relative path as a loose file next to index.html.
  function textureSource(name) {
    if (typeof name !== 'string' || /^(?:blob|rkasset|data):/.test(name) || name.includes('/__rk_assets__/')) return name;
    const cached = PIXI.utils?.TextureCache?.[name];
    if (cached?.baseTexture && !cached.destroyed && !cached.baseTexture.destroyed) return name;
    const key = registered(name);
    return key && images.test(key) ? KDModFiles[key] : name;
  }
  for (const method of ['from','fromURL']) {
    const original = PIXI.Texture[method];
    if (typeof original !== 'function') continue;
    PIXI.Texture[method] = function(source, ...args) {
      return original.call(this,textureSource(source),...args);
    };
  }
  function track(url, work) {
    if (pending.has(url)) return pending.get(url);
    KDLoadingMax++;
    const task = work().catch(err => {
      status.errors.push(String(err));
      console.warn('[Rusted Kinks] Mod asset', err);
      throw err;
    }).finally(() => {
      KDLoadingDone++;
      pending.delete(url);
    });
    pending.set(url,task);
    // Old mods often start a preload without awaiting the return value.
    api.ready = Promise.allSettled([api.ready,task]).then(() => status);
    return task;
  }
  async function image(url,opts) {
    const texture = await PIXI.Texture.fromURL(url,opts);
    if (!texture?.baseTexture?.valid) throw Error('Invalid mod image');
    return texture;
  }
  async function sheet(key,url,linked=false) {
    const data = await (await fetch(url)).json();
    if (!data.meta?.image || !data.frames) return data;
    const dir = key.slice(0,key.lastIndexOf('/')+1);
    const relative = name => {
      const target = lookup(dir + clean(name));
      if (!target) throw Error('Missing atlas entry ' + name);
      return target;
    };
    const texture = await image(KDModFiles[relative(data.meta.image)]);
    const result = new PIXI.Spritesheet(texture.baseTexture,data);
    await result.parse();
    status.sheets++;
    status.frames += Object.keys(result.textures).length;
    if (!linked && Array.isArray(data.meta.related_multi_packs)) {
      result.linkedSheets = await Promise.all(data.meta.related_multi_packs.map(async name => {
        const sibling = relative(name);
        return sheet(sibling,KDModFiles[sibling],true);
      }));
    }
    return result;
  }
  // Only handle files in KD's mod registry. Keep stock parser selection and
  // any third-party loaders intact for everything else.
  function match(request) {
    const parser = request?.loadParser;
    if (parser && !['modAtlasLoader','modTextureLoader','loadTextures'].includes(parser)) return;
    const src = typeof request === 'string' ? request : request?.src;
    if (typeof src !== 'string') return;
    const key = registered(src);
    if (!key || !(images.test(key) || parser === 'modAtlasLoader' || /(?:^|\/)TextureAtlas\/.+\.json$/i.test(key))) return;
    return {src,key,url:KDModFiles[key]};
  }
  function load(request, progress) {
    if (Array.isArray(request)) {
      if (!request.some(match)) return stock.apply(this,arguments);
      let done = 0;
      return Promise.all(request.map(async item => {
        const key = typeof item === 'string' ? item : item.src;
        const value = await load.call(this,item);
        progress?.(++done/request.length);
        return [key,value];
      })).then(Object.fromEntries);
    }
    const found = match(request);
    if (!found) return stock.apply(this,arguments);
    const {key,src,url} = found;
    const cached = assets.cache.has(url) && assets.cache.get(url);
    const task = cached?.baseTexture?.valid && !cached.destroyed ? Promise.resolve(cached) :
      track(url,() => images.test(key) ? image(url,request?.data) : sheet(key,url));
    return task.then(value => {
      remember(url,value);
      remember(src,value);
      remember(key,value);
      for (const name of [request?.alias ?? []].flat()) {
        aliases.set(name,key);
        remember(name,value);
      }
      progress?.(1);
      return value;
    });
  }
  assets.load = load;

  const preload = PreloadDisplacement;
  PreloadDisplacement = function(list) {
    if (!Array.isArray(list)) return preload.apply(this,arguments);
    const stockNames = [], tasks = [];
    for (const name of list) {
      const key = lookup(name);
      if (!key || !images.test(key)) {stockNames.push(name);continue}
      const url = KDModFiles[key];
      tasks.push(track(url,() => image(url,{resourceOptions:{scale:DisplacementScale}})).then(t => {
        PIXI.Texture.addToCache(t,name);
        status.masks++;
      }));
    }
    if (!tasks.length) return preload.apply(this,arguments);
    if (stockNames.length) tasks.push(preload.call(this,stockNames));
    // As in KD, one absent optional mask must not abort the load.
    return Promise.allSettled(tasks);
  };

  KDAddEvent(KDEventMapGeneric, 'afterLoadMods', 'RKModAssets', () => {
    delete KDEventMapGeneric.afterLoadMods.RKModAssets;
    if (!KDModLoadOrder.some(entry => {
      const info = KDModInfo[entry.name];
      return info?.modname === 'AppendixB (Patched)' && String(info.modbuild) === '0.4401';
    })) return;
    for (const name of KDModLoadOrder.filter(e => KDModInfo[e.name]?.modname === 'AppendixB (Patched)')
      .flatMap(e => e.fileorder)) {
      const path = clean(name);
      if (!images.test(path) || !lookup(path) || assets.resolver.hasKey?.(path)) continue;
      assets.load(path).then(() => status.icons++, () => {});
    }
  });
 }
})();
