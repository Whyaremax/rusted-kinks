// SPDX-License-Identifier: MPL-2.0
// KD 5.5.14 turn and map optimizations, adapted from Kinky Dungeon (Ada18980).
(() => {
'use strict';
if (globalThis.KD5514Turns || (globalThis.KDHybridBootstrapConfig && globalThis.KDHybridBootstrapConfig.upstreamVersion!=='5.5.14'))return;
function fingerprint(fn) {
  const s=fn.toString();
  let h=2166136261;
  for(let i=0;i<s.length;i++)h=Math.imul(h^s.charCodeAt(i),16777619);
  return s.length+':'+(h>>>0);
}
// Embedded by package.py. Keep the Map authoritative for fallback and nested searches.
let heap, owner;
const wasmStats={searches:0,pops:0,fallbacks:0};
try {
  const bytes=Uint8Array.from(atob('__RK_PATH_WASM__'),c=>c.charCodeAt(0));
  heap=new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
} catch { heap=null; }
function offer(queue,key,node){
  return Number.isInteger(key)&&key>=0&&key<65536&&Number.isFinite(node.f)&&queue.put(key,node.f);
}
const xy=(function coordinates() {
  // Only strings are memoized. No entity, tile, path or gameplay state survives a query.
  const cells=new Array(144*144);
  function key(x,y) {
    if((x|0)!==x||(y|0)!==y||x< -16||y< -16||x>=128||y>=128)return x+','+y;
    const i=(x+16)*144+y+16;
    return cells[i]??(cells[i]=x+','+y);
  }
  // Repeated start/end searches during map creation share a small set of destinations.
  const pools=[];
  function pool(endx,endy,tiles) {
    if(typeof endx!=='number'||typeof endy!=='number'||typeof tiles!=='string'||tiles.length>64
       ||globalThis.KDHybridSourcePatchControl?.disablePathCacheHoistedKeySuffix)return null;
    for(let i=0;i<pools.length;i++) {
      const p=pools[i];
      if(p.x===endx&&p.y===endy&&p.tiles===tiles)return p;
    }
    if(pools.length===4)pools.shift();
    const p={x:endx,y:endy,tiles,suffix:','+endx+','+endy+','+tiles,rows:[]};
    pools.push(p);
    return p;
  }
  function pathKey(p,x,y) {
    if((x|0)!==x||(y|0)!==y||x<0||x>=128||y<0||y>=128)return key(x,y)+p.suffix;
    const row=p.rows[x]??(p.rows[x]=[]);
    return row[y]??(row[y]=key(x,y)+p.suffix);
  }
  return {key,pool,pathKey};
})();
const baseRelation=globalThis.KDFactionRelation, baseSelect=globalThis.KinkyDungeonGetEnemy;
const installed=[], skipped=[];
function install(name,expected,fn) {
  const existing=globalThis[name];
  if(typeof existing!=='function'||(fingerprint(existing)!==expected && !(name==="KDSetPathfindCache" && fingerprint(existing)==="362:223836217"))){skipped.push(name);return;}
  globalThis[name]=fn;
  installed.push(name);
}
install("KDSetPathfindCache","655:3923238179",function KDSetPathfindCache(PathMap, newPath, endx, endy, Tiles, Finalindex) {

    const pool=xy.pool(endx,endy,Tiles);
    for(let i=0;i<newPath.length-1;i++) {
        const pt=newPath[i];
        const index=pool ? xy.pathKey(pool,pt.x,pt.y) : String(pt.x)+','+pt.y+','+endx+','+endy+','+Tiles;
        PathMap.set(index,newPath.slice(i+1));
    }
    if(Finalindex)PathMap.set(Finalindex,newPath.slice(0));
});
install("KinkyDungeonFindPath","15538:1737398913",function KinkyDungeonFindPath(startx, starty, endx, endy, blockEnemy, blockPlayer, ignoreLocks, Tiles, RequireLight, noDoors, needDoorMemory, Enemy, trimLongDistance, heuristicOverride, taxicab, ignoreTrafficLaws, allowPassable, ignoreAllWeighting, Leashtarget, RequireFog, EnemyWeight, ignoreBlockers, preferFog, treatInvisibleAsEmpty) {
    if (preferFog) {
        let ret = KinkyDungeonFindPath(startx, starty, endx, endy, blockEnemy, blockPlayer, ignoreLocks, Tiles, RequireLight, noDoors, needDoorMemory, Enemy, trimLongDistance, heuristicOverride, taxicab, ignoreTrafficLaws, allowPassable, ignoreAllWeighting, Leashtarget, true, EnemyWeight, ignoreBlockers, false, treatInvisibleAsEmpty);
        if (ret)
            return ret;
        RequireFog = false;
    }
    let tileShort = Tiles;
    if (Tiles == KinkyDungeonMovableTilesSmartEnemy)
        tileShort = "TSE";
    else if (Tiles == KinkyDungeonMovableTilesEnemy)
        tileShort = "TE";
    else if (Tiles == KinkyDungeonGroundTiles)
        tileShort = "TG";
    const pool = (!blockEnemy && !blockPlayer && !RequireLight && !RequireFog && !noDoors && !needDoorMemory) ? xy.pool(endx,endy,tileShort) : null;
    let index = pool ? xy.pathKey(pool,startx,starty) : `${startx},${starty},${endx},${endy},${tileShort}`;
    if (!blockEnemy && !blockPlayer && !RequireLight && !RequireFog && !noDoors && !needDoorMemory) {
        if (ignoreLocks) {
            if (KDPathCacheIgnoreLocks.has(index)) {
                KDPathfindingCacheHits++;
                if (KDPathCacheIgnoreLocks.get(index)[0] && KDistChebyshev(KDPathCacheIgnoreLocks.get(index)[0].x - startx, KDPathCacheIgnoreLocks.get(index)[0].y - starty) < 1.5)
                    return KDPathCacheIgnoreLocks.get(index).slice(0);
                else
                    KDPathCacheIgnoreLocks.delete(index);
            }
        }
        else {
            if (KDPathCache.has(index)) {
                KDPathfindingCacheHits++;
                if (KDPathCache.get(index)[0] && KDistChebyshev(KDPathCache.get(index)[0].x - startx, KDPathCache.get(index)[0].y - starty) < 1.5)
                    return KDPathCache.get(index).slice(0);
                else
                    KDPathCache.delete(index);
            }
            if (tileShort == "TSE" && KDIsSmartUnreachable(startx, starty, endx, endy)) {
                return null;
            }
            else if (tileShort == "TE" && KDIsUnreachable(startx, starty, endx, endy)) {
                return null;
            }
            else if (tileShort == "TG" && KDIsGroundUnreachable(startx, starty, endx, endy)) {
                return null;
            }
        }
    }
    if (KDistChebyshev(startx - endx, starty - endy) < 1.5) {
        return [{ x: endx, y: endy }];
    }
    function heuristic(xx, yy, endxx, endyy) {
        return 0.5 * KDistEuclideanApprox((xx - endxx), (yy - endyy));
    }
    let heur = heuristicOverride || heuristic;
    let TilesTemp = Tiles;
    if (noDoors)
        TilesTemp = Tiles.replace("D", "");
    let start = { x: startx, y: starty, g: 0, f: 0, s: 0 };
    let open = new Map();
    open.set(startx + starty * KDMapData.GridWidth, start);
    let closed = new Map();
    let costBonus = 0;
    let MapTile = null;
    let moveCost = 1;
    let succ = new Map();
    let xx = 0;
    let yy = 0;
    let loc = "";
    let allowWiredDoors = TilesTemp.includes('D') && (!Enemy || !KDIsFlying(Enemy));
    let queue=null, tried=false;
    while (open.size > 0) {
        if (trimLongDistance && (closed.size > KDPFTrim || open.size > 3 * KDPFTrim)) {
            console.log("Quit pathfinding");
            return undefined;
        }
        let lowest_old = undefined;
        let lowest = undefined;
        let lc = 1000000000;
        let dx = 0;
        let dy = 0;
        if (!tried && heap && open.size>=48) {
            tried=true;
            owner={};
            queue=owner;
            heap.reset();
            for (const [key,node] of open) {
                if (!offer(heap,key,node)) {queue=null; wasmStats.fallbacks++; break;}
            }
            if(queue) wasmStats.searches++;
        }
        if(queue && queue===owner) {
            const key=heap.pop();
            lowest=open.get(key);
            if(key<0 || !lowest){queue=null; lowest=undefined; wasmStats.fallbacks++;}
            else wasmStats.pops++;
        }
        if(!lowest) open.forEach(o => {
            if (o.f < lc) {
                lc = o.f;
                lowest_old = lowest;
                lowest = o;
            }
        });
        if (lowest) {
            let lowLoc = xy.key(lowest.x,lowest.y);
            let locIndex = pool ? xy.pathKey(pool,lowest.x,lowest.y) : (!blockEnemy && !blockPlayer && !RequireLight && !RequireFog && !noDoors && !needDoorMemory) ?
                `${lowLoc},${endx},${endy},${tileShort}` : null;
            let lowIndex = lowest.x + lowest.y * KDMapData.GridWidth;
            let cacheHit = !blockEnemy && !blockPlayer && !RequireLight && !RequireFog && !noDoors && !needDoorMemory
                && ((ignoreLocks && KDPathCacheIgnoreLocks.has(locIndex)) || (!ignoreLocks && KDPathCache.has(locIndex)));
            moveCost = 1;
            succ = new Map();
            for (let x = -1; x <= 1; x++) {
                for (let y = -1; y <= 1; y++) {
                    if ((x != 0 || y != 0) && (!taxicab || y == 0 || x == 0)) {
                        xx = lowest.x + x;
                        yy = lowest.y + y;
                        if (xx < -20 || xx >= KDMapData.GridWidth + 20)
                            continue;
                        if (yy < -20 || yy >= KDMapData.GridHeight + 20)
                            continue;
                        loc = xy.key(xx,yy);
                        let tile = (xx == endx && yy == endy) ? "" : KinkyDungeonMapGet(xx, yy);
                        MapTile = KinkyDungeonTilesGet(loc);
                        const useWiredDoor = allowWiredDoors && KDWiredDoorPathable(lowest.x, lowest.y, MapTile);
                        if (xx == endx && yy == endy) {
                            closed.set(lowIndex, lowest);
                            let newPath = KinkyDungeonGetPath(closed, lowest.x, lowest.y, endx, endy);
                            if (!blockEnemy && !blockPlayer && !RequireLight && !RequireFog && !noDoors && !needDoorMemory) {
                                if (ignoreLocks) {
                                    if (!KDPathCacheIgnoreLocks.has(index))
                                        KDSetPathfindCache(KDPathCacheIgnoreLocks, newPath, endx, endy, tileShort, index);
                                }
                                else {
                                    if (!KDPathCache.has(index))
                                        KDSetPathfindCache(KDPathCache, newPath, endx, endy, tileShort, index);
                                }
                            }
                            KDPathfindingCacheFails++;
                            if (newPath.length > 0 && TilesTemp.includes(KinkyDungeonMapGet(newPath[0].x, newPath[0].y)))
                                return newPath;
                            else
                                return undefined;
                        }
                        else if (cacheHit) {
                            let newPath = [];
                            if (ignoreLocks) {
                                closed.set(lowIndex, lowest);
                                newPath = KinkyDungeonGetPath(closed, lowest.x, lowest.y);
                                let endPath = KDPathCacheIgnoreLocks.get(locIndex);
                                KDPathfindingCacheHits++;
                                newPath.push(...endPath);
                            }
                            else {
                                closed.set(lowIndex, lowest);
                                newPath = KinkyDungeonGetPath(closed, lowest.x, lowest.y);
                                let endPath = KDPathCache.get(locIndex);
                                KDPathfindingCacheHits++;
                                newPath.push(...endPath);
                            }
                            if (newPath.length > 0) {
                                if (newPath[0] && KDistChebyshev(newPath[0].x - startx, newPath[0].y - starty) < 1.5) {
                                    if (ignoreLocks) {
                                        if (!KDPathCacheIgnoreLocks.has(index))
                                            KDSetPathfindCache(KDPathCacheIgnoreLocks, newPath, endx, endy, tileShort, index);
                                    }
                                    else {
                                        if (!KDPathCache.has(index))
                                            KDSetPathfindCache(KDPathCache, newPath, endx, endy, tileShort, index);
                                    }
                                    return newPath;
                                }
                                else if (ignoreLocks) {
                                    KDPathCacheIgnoreLocks.delete(locIndex);
                                }
                                else {
                                    KDPathCache.delete(locIndex);
                                }
                            }
                            else
                                return undefined;
                        }
                        else if ((!RequireLight || KinkyDungeonVisionGet(xx, yy) > 0)
                            && (!RequireFog || KinkyDungeonVisionGet(xx, yy) > 0 || KinkyDungeonFogGet(xx, yy) > 0)
                            && ((treatInvisibleAsEmpty &&
                                !(KinkyDungeonVisionGet(xx, yy) > 0 || KinkyDungeonFogGet(xx, yy) > 0))
                                || ((TilesTemp.includes(tile) || useWiredDoor)
                                    && (ignoreLocks || !MapTile || !MapTile.Lock || (Enemy && KDLocks[MapTile.Lock].canNPCPass(xx, yy, MapTile, Enemy)))
                                    && (ignoreBlockers || !KinkyDungeonEnemyAt(xx, yy)?.Enemy?.immobile)
                                    && (!blockEnemy || !!EnemyWeight
                                        || ((needDoorMemory && KinkyDungeonVisionGet(xx, yy) <= 0.1)
                                            || ((Leashtarget > 0 && Leashtarget == KinkyDungeonEnemyAt(xx, yy)?.leash?.entity)
                                                || KinkyDungeonNoEnemyExceptSub(xx, yy, false, Enemy)
                                                || (allowPassable && KDCanPassEnemy(KDPlayer(), KinkyDungeonEnemyAt(xx, yy))))))
                                    && (!blockPlayer || KinkyDungeonPlayerEntity.x != xx || KinkyDungeonPlayerEntity.y != yy)
                                    && (!needDoorMemory || tile != "d" || KDMapData.TilesMemory[xx + "," + yy]?.includes("Open") || useWiredDoor)))) {
                            costBonus = 0;
                            if (!treatInvisibleAsEmpty || (KinkyDungeonFogGet(xx, yy) > 0 || KinkyDungeonVisionGet(xx, yy) > 0)) {
                                if (EnemyWeight && (!treatInvisibleAsEmpty || KinkyDungeonVisionGet(xx, yy) > 0)) {
                                    if (!(((needDoorMemory && KinkyDungeonVisionGet(xx, yy) <= 0.1)
                                        || ((Leashtarget > 0 && Leashtarget == KinkyDungeonEnemyAt(xx, yy)?.leash?.entity)
                                            || KinkyDungeonNoEnemyExceptSub(xx, yy, false, Enemy)
                                            || (allowPassable && KDCanPassEnemy(KDPlayer(), KinkyDungeonEnemyAt(xx, yy))))))) {
                                        costBonus += EnemyWeight;
                                    }
                                }
                                if (!ignoreTrafficLaws && !ignoreAllWeighting) {
                                    if (KDEffectTileTagsLoc(loc)?.danger)
                                        costBonus += 12;
                                    if (Enemy) {
                                        if (KDTileSlows(Enemy, xx, yy))
                                            costBonus += 3;
                                    }
                                    else if (tile == "V" && !(MapTile?.Sfty))
                                        costBonus = 14;
                                    else if (tile == "N")
                                        costBonus = 30;
                                    else if (tile == "D")
                                        costBonus = 2.5;
                                    else if (tile == "g")
                                        costBonus = 5;
                                    else if (tile == "L")
                                        costBonus = 4;
                                    else if (tile == "T")
                                        costBonus = 2;
                                    costBonus = (MapTile && MapTile.Lock) ? costBonus + 2 : costBonus;
                                    costBonus = (MapTile && MapTile.OL) ? costBonus + 12 : costBonus;
                                    costBonus = (KDMapData.Traffic?.length > 0 && KDMapData.Traffic[yy])
                                        ? costBonus + (KDMapData.Traffic[yy][xx] || 0) : costBonus;
                                    costBonus = Math.max(0, costBonus);
                                }
                                else if (!ignoreAllWeighting) {
                                    if (tile == "V" && !(MapTile?.Sfty))
                                        costBonus = 3;
                                    else if (tile == "N")
                                        costBonus = 8;
                                    else if (tile == "L")
                                        costBonus = 2;
                                }
                            }
                            else
                                costBonus = 10;
                            if (!!x && !!y) {
                                let parent = lowest.s ? closed.get(lowest.s) : undefined;
                                if (parent) {
                                    dx = lowest.x - parent.x;
                                    dy = lowest.y - parent.y;
                                    if (dx != x || dy != y) {
                                        costBonus += 0.41;
                                    }
                                    else
                                        costBonus += 0.1;
                                }
                                else {
                                    costBonus += 0.4;
                                }
                            }
                            succ.set(xx + KDMapData.GridWidth * yy, { x: xx, y: yy,
                                g: moveCost + costBonus + lowest.g,
                                f: moveCost + costBonus + lowest.g + heur(xx, yy, endx, endy),
                                s: lowIndex });
                        }
                    }
                }
            }
            succ.forEach(s => {
                let q = s.x + KDMapData.GridWidth * s.y;
                let openSucc = open.get(q);
                if (!openSucc || openSucc.f > s.f) {
                    let closedSucc = closed.get(q);
                    if (!closedSucc || closedSucc.f > s.f) {
                        open.set(q, s);
                        if(queue && queue===owner && q!==lowIndex && !offer(heap,q,s)){
                            queue=null; wasmStats.fallbacks++;
                        }
                    }
                }
            });
            open.delete(lowIndex);
            closed.set(lowIndex, lowest);
        }
        else {
            open.clear();
            console.log("Pathfinding error! Please report this!");
        }
    }
    if (!blockEnemy && !blockPlayer && !RequireLight && !RequireFog && !noDoors && !needDoorMemory && !ignoreLocks) {
        if (tileShort == "TSE") {
            KDSmartUnreachable.set(startx + ',' + starty + ',' + endx + ',' + endy, true);
        }
        else if (tileShort == "TE") {
            KDUnreachable.set(startx + ',' + starty + ',' + endx + ',' + endy, true);
        }
        else if (tileShort == "TG") {
            KDGroundUnreachable.set(startx + ',' + starty + ',' + endx + ',' + endy, true);
        }
    }
    return undefined;
});
install("KDNearbyEnemies","2393:2807092640",function KDNearbyEnemies(x, y, dist, hostileEnemy, cheb, nonhostileEnemy, hostileNotAggressive) {
    let cache = KDGetEnemyCache();
    let list = [];
    if (!cache || (3 * dist * dist > KDMapData.Entities.length)) {
        if (cheb) {
            for (let e of KDMapData.Entities) {
                if (KDistChebyshev(x - e.x, y - e.y) <= dist
                    && (!hostileEnemy ||
                        (hostileNotAggressive ? KDHostile(e, hostileEnemy) : KinkyDungeonAggressive(hostileEnemy, e)))
                    && (!nonhostileEnemy ||
                        !(hostileNotAggressive ? KDHostile(e, nonhostileEnemy) : KinkyDungeonAggressive(nonhostileEnemy, e))))
                    list.push(e);
            }
        }
        else {
            for (let e of KDMapData.Entities) {
                if (KDistEuclideanSquared(x - e.x, y - e.y) <= dist * dist
                    && (!hostileEnemy ||
                        (hostileNotAggressive ? KDHostile(e, hostileEnemy) : KinkyDungeonAggressive(hostileEnemy, e)))
                    && (!nonhostileEnemy ||
                        !(hostileNotAggressive ? KDHostile(e, nonhostileEnemy) : KinkyDungeonAggressive(nonhostileEnemy, e))))
                    list.push(e);
            }
        }
    }
    else {
        let e = null;
        let xmin = Math.floor(x - dist);
        let xmax = Math.ceil(x + dist);
        let ymin = Math.floor(y - dist);
        let ymax = Math.ceil(y + dist);
        if (cheb) {
            for (let X = xmin; X < xmax; X++)
                for (let Y = ymin; Y < ymax; Y++)
                    if (KDistChebyshev(X - x, Y - y) <= dist) {
                        e = cache.get(xy.key(X,Y));
                        if (e && (!hostileEnemy || KDHostile(e, hostileEnemy))
                            && (!nonhostileEnemy || !KDHostile(e, nonhostileEnemy)))
                            list.push(e);
                    }
        }
        else {
            for (let X = xmin; X < xmax; X++)
                for (let Y = ymin; Y < ymax; Y++) {
                    e = cache.get(xy.key(X,Y));
                    if (e && KDistEuclideanSquared(X - x, Y - y) <= dist * dist && (!hostileEnemy || KDHostile(e, hostileEnemy))
                        && (!nonhostileEnemy || !KDHostile(e, hostileEnemy)))
                        list.push(e);
                }
        }
    }
    return list;
});
install("KinkyDungeonEnemyAt","366:2493241425",function KinkyDungeonEnemyAt(x, y, mapData) {
    if (!mapData)
        mapData = KDMapData;
    if (mapData == KDMapData) {
        let cache = KDGetEnemyCache();
        if (cache)
            return cache.get(xy.key(x,y));
    }
    for (let enemy of mapData.Entities) {
        if (enemy.x == x && enemy.y == y)
            return enemy;
    }
    return null;
});
install("KDGetEnemyCache","791:3203000497",function KDGetEnemyCache() {
    if (KDUpdateEnemyCache || !KDEnemyCache) {
        KDUpdateEnemyCache = false;
        KDEnemyCache = new Map();
        KDEnemyEventCache = new Map();
        KDIDCache = new Map();
        for (let e of KDMapData.Entities) {
            if (e.Enemy?.events) {
                for (let event of e.Enemy.events) {
                    if (!KDEnemyEventCache.get(event.trigger)) {
                        KDEnemyEventCache.set(event.trigger, new Map());
                    }
                    KDEnemyEventCache.get(event.trigger).set(e.id, true);
                }
            }
            KDEnemyCache.set(xy.key(e.x,e.y), e);
            KDIDCache.set(e.id, e);
        }
    }
    return KDEnemyCache;
});
install("KinkyDungeonGetEnemy","5403:2790992367",function KinkyDungeonGetEnemy(enemytags, Level, Index, Tile, requireTags, alliances, bonusTags, filterTags, requireSingleTag, minWeight = 0.0, minWeightFallback = true, noOverrideFloor = false) {
    if ((requireTags && !Array.isArray(requireTags)) || (requireSingleTag && !Array.isArray(requireSingleTag))
        || (filterTags && !Array.isArray(filterTags)) || KDFactionRelation !== baseRelation)
        return baseSelect.apply(this,arguments);
    let enemyWeightTotal = 0;
    let enemyWeights = [];
    let tags = Object.assign([], enemytags);
    for (let t of KDPerkToggleTags) {
        if (KinkyDungeonStatsChoice.get(t)) {
            tags.push(t);
        }
    }
    const hasGrate=tags.includes("grate");
    const noOverride=["boss","miniboss","elite","minor"];
    const special=tags.map(t=>noOverride.includes(t));
    for (let enemy of KinkyDungeonEnemies) {
        let effLevel = Level + 25 * KinkyDungeonNewGame;
        let weightMulti = 1.0;
        let weightBonus = 0;
        if (!KinkyDungeonStatsChoice.get("arousalMode") && enemy.arousalMode)
            continue;
        if (!(effLevel >= enemy.minLevel && (!enemy.maxLevel || effLevel < enemy.maxLevel))) continue;
        if (filterTags && filterTags.some(tag => enemy.tags[tag])) continue;
        if (!enemy.terrainTags?.grate && hasGrate) continue;
        {
            let rt = true;
            let rst = false;
            if (requireTags)
                for (let t of requireTags) {
                    if (!enemy.tags[t]) {
                        rt = false;
                        break;
                    }
                }
            if (requireSingleTag)
                for (let t of requireSingleTag) {
                    if (enemy.tags[t]) {
                        rst = true;
                        break;
                    }
                }
            else
                rst = true;
            if (!rt || !rst) continue;
        }
        if (enemy.shrines) {
            for (let shrine of enemy.shrines) {
                if (KinkyDungeonGoddessRep[shrine]) {
                    let rep = KinkyDungeonGoddessRep[shrine];
                    if (rep > 0)
                        weightMulti *= Math.max(0, 1 - rep / 100);
                    else if (rep < 0) {
                        weightMulti = Math.max(weightMulti, Math.max(1, 1 - rep / 100));
                        weightBonus = Math.max(weightBonus, Math.min(10, -rep / 10));
                    }
                }
            }
        }
        let overrideFloor = false;
        for (let j=0; j<tags.length; j++) {
            const t=tags[j];
            if (!noOverrideFloor && !enemy.noOverrideFloor && !special[j]) {
                if (enemy.tags[t]) {
                    overrideFloor = true;
                    weightMulti *= 1.25;
                }
            }
            else if (special[j]) {
                if (enemy.outOfBoxWeightMult) {
                    weightMulti *= 1.25;
                }
                else {
                    weightMulti *= 0.1;
                }
            }
        }
        if (!(overrideFloor || enemy.allFloors || !enemy.floors || enemy.floors[Index])) {
            continue;
        }
        if (bonusTags)
            for (let t of Object.entries(bonusTags)) {
                if (enemy.tags[t[0]]) {
                    weightBonus += t[1].bonus;
                    weightMulti *= t[1].mult;
                }
            }
        if (weightMulti == 0)
            continue;
        if ((!alliances?.requireHostile || (alliances?.requireHostile == "Player" && !enemy.faction) || (enemy.faction && KDFactionRelation(alliances?.requireHostile, enemy.faction) <= -0.5))
            && (!alliances?.requireNonFriendly || (alliances?.requireNonFriendly == "Player" && !enemy.faction) || (enemy.faction && KDFactionRelation(alliances?.requireNonFriendly, enemy.faction) <= 0.1))
            && (!alliances?.requireAllied || (alliances?.requireAllied == "Player" && !enemy.faction) || (enemy.faction && KDFactionRelation(alliances?.requireAllied, enemy.faction) > 0.2))
            && (!alliances?.requireNonHostile || (alliances?.requireNonHostile == "Player" && !enemy.faction) || (enemy.faction && KDFactionRelation(alliances?.requireNonHostile, enemy.faction) > -0.49))
            && (KinkyDungeonGroundTiles.includes(Tile) || !enemy.tags.spawnFloorsOnly)
            && !KDDefaultAvoidTiles.includes(Tile)) {
            {
                let weight = enemy.weight + weightBonus;
                if (enemy.terrainTags) {
                    if (enemy.terrainTags.increasingWeight)
                        weight += enemy.terrainTags.increasingWeight * Math.floor(Level / KDLevelsPerCheckpoint);
                    for (let tag of tags)
                        if (enemy.terrainTags[tag])
                            weight += enemy.terrainTags[tag];
                }
                if (enemy.weightMult)
                    weightMulti *= enemy.weightMult;
                if (weight > minWeight) {
                    enemyWeights.push({ enemy: enemy, weight: enemyWeightTotal });
                    enemyWeightTotal += Math.max(0, weight * weightMulti);
                }
            }
        }
    }
    let selection = KDRandom() * enemyWeightTotal;
    for (let L = enemyWeights.length - 1; L >= 0; L--) {
        if (selection > enemyWeights[L].weight) {
            if (enemyWeights[L].enemy.name == "Mimic")
                console.log("Mimic says boo");
            return enemyWeights[L].enemy;
        }
    }
    if (minWeight > 0 && minWeightFallback)
        return KinkyDungeonGetEnemy(enemytags, Level, Index, Tile, requireTags, alliances, bonusTags, filterTags, requireSingleTag, 0, false);
    return undefined;
});
globalThis.KD5514Turns={installed,skipped,wasm:!!heap,wasmStats};
})();
