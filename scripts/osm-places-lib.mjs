// Search fix: pure helpers for scripts/osm-places.mjs (read an OpenStreetMap .osm.pbf file, pick the named places
// customers search for, work out their sector and district). No network or database here, so tests can use them.
import { inflateSync } from "node:zlib"
import { PbfReader as Pbf } from "pbf"

// ── Reading .osm.pbf (https://wiki.openstreetmap.org/wiki/PBF_Format) ──────────────────────────────────────────

/** Every OSMData block of a .osm.pbf file as raw bytes, in file order (nodes, then ways, then relations). */
export function* pbfBlocks(file) {
  let at = 0
  while (at + 4 <= file.length) {
    const headerSize = file.readUInt32BE(at)
    at += 4
    const header = new Pbf(file.subarray(at, at + headerSize)).readFields((tag, out, pbf) => {
      if (tag === 1) out.type = pbf.readString()
      else if (tag === 3) out.size = pbf.readVarint()
    }, { type: "", size: 0 })
    at += headerSize
    const blob = file.subarray(at, at + header.size)
    at += header.size
    if (header.type !== "OSMData") continue
    const parts = new Pbf(blob).readFields((tag, out, pbf) => {
      if (tag === 1) out.raw = pbf.readBytes()
      else if (tag === 3) out.zlib = pbf.readBytes()
      else if (tag === 4 || tag === 7) out.unsupported = true
    }, {})
    if (parts.unsupported) throw new Error("This .osm.pbf uses a compression this script can't read (use the Geofabrik file)")
    yield parts.raw ? Buffer.from(parts.raw) : inflateSync(parts.zlib)
  }
}

/**
 * Reads one block and calls back for its nodes, ways and relations (only the kinds asked for, so passes that don't
 * need nodes skip them quickly). Tags come as a plain object.
 * - node(id, lat, lng, tags)   tags is undefined for untagged nodes
 * - way(id, refs, tags)
 * - relation(id, members, tags) members: { type: "node" | "way" | "relation", ref, role }
 */
export function readBlock(bytes, handlers) {
  const block = { strings: [], groups: [], granularity: 100, latOffset: 0, lonOffset: 0 }
  new Pbf(bytes).readFields((tag, out, pbf) => {
    if (tag === 1) pbf.readMessage((t, list, p) => { if (t === 1) list.push(p.readString()) }, out.strings)
    else if (tag === 2) {
      const length = pbf.readVarint()
      out.groups.push([pbf.pos, pbf.pos + length])
      pbf.pos += length
    }
    else if (tag === 17) out.granularity = pbf.readVarint()
    else if (tag === 19) out.latOffset = pbf.readVarint(true)
    else if (tag === 20) out.lonOffset = pbf.readVarint(true)
  }, block)
  const reader = new Pbf(bytes)
  const s = block.strings
  const scale = (value, offset) => (offset + block.granularity * value) * 1e-9
  const tagsOf = (keys, vals) => {
    if (!keys.length) return undefined
    const tags = {}
    for (let i = 0; i < keys.length; i += 1) tags[s[keys[i]]] = s[vals[i]]
    return tags
  }
  for (const [start, end] of block.groups) {
    reader.pos = start
    reader.readFields((tag, _, pbf) => {
      if (tag === 2 && handlers.node) readDense(pbf, handlers.node, s, (lat) => scale(lat, block.latOffset), (lon) => scale(lon, block.lonOffset))
      else if (tag === 1 && handlers.node) {
        const node = pbf.readMessage(readNode, { id: 0, keys: [], vals: [], lat: 0, lon: 0 })
        handlers.node(node.id, scale(node.lat, block.latOffset), scale(node.lon, block.lonOffset), tagsOf(node.keys, node.vals))
      } else if (tag === 3 && handlers.way) {
        const way = pbf.readMessage(readWay, { id: 0, keys: [], vals: [], refs: [] })
        let ref = 0
        handlers.way(way.id, way.refs.map((delta) => (ref += delta)), tagsOf(way.keys, way.vals))
      } else if (tag === 4 && handlers.relation) {
        const rel = pbf.readMessage(readRelation, { id: 0, keys: [], vals: [], roles: [], ids: [], types: [] })
        let ref = 0
        const members = rel.ids.map((delta, i) => ({ type: MEMBER_TYPES[rel.types[i]] ?? "node", ref: (ref += delta), role: s[rel.roles[i]] ?? "" }))
        handlers.relation(rel.id, members, tagsOf(rel.keys, rel.vals))
      }
    }, null, end)
  }
}

const MEMBER_TYPES = ["node", "way", "relation"]

function readNode(tag, node, pbf) {
  if (tag === 1) node.id = pbf.readSVarint()
  else if (tag === 2) pbf.readPackedVarint(node.keys)
  else if (tag === 3) pbf.readPackedVarint(node.vals)
  else if (tag === 8) node.lat = pbf.readSVarint()
  else if (tag === 9) node.lon = pbf.readSVarint()
}

function readWay(tag, way, pbf) {
  if (tag === 1) way.id = pbf.readVarint()
  else if (tag === 2) pbf.readPackedVarint(way.keys)
  else if (tag === 3) pbf.readPackedVarint(way.vals)
  else if (tag === 8) pbf.readPackedSVarint(way.refs)
}

function readRelation(tag, rel, pbf) {
  if (tag === 1) rel.id = pbf.readVarint()
  else if (tag === 2) pbf.readPackedVarint(rel.keys)
  else if (tag === 3) pbf.readPackedVarint(rel.vals)
  else if (tag === 8) pbf.readPackedVarint(rel.roles, true)
  else if (tag === 9) pbf.readPackedSVarint(rel.ids)
  else if (tag === 10) pbf.readPackedVarint(rel.types)
}

function readDense(pbf, onNode, s, latOf, lonOf) {
  const dense = pbf.readMessage((tag, out, p) => {
    if (tag === 1) p.readPackedSVarint(out.ids)
    else if (tag === 8) p.readPackedSVarint(out.lats)
    else if (tag === 9) p.readPackedSVarint(out.lons)
    else if (tag === 10) p.readPackedVarint(out.kv, true)
  }, { ids: [], lats: [], lons: [], kv: [] })
  let id = 0
  let lat = 0
  let lon = 0
  let k = 0
  for (let i = 0; i < dense.ids.length; i += 1) {
    id += dense.ids[i]
    lat += dense.lats[i]
    lon += dense.lons[i]
    let tags
    while (k < dense.kv.length && dense.kv[k] !== 0) {
      tags ??= {}
      tags[s[dense.kv[k]]] = s[dense.kv[k + 1]]
      k += 2
    }
    k += 1
    onNode(id, latOf(lat), lonOf(lon), tags)
  }
}

// ── Which features become search places ─────────────────────────────────────────────────────────────────────

const AMENITY = {
  hospital: ["hospital", 7], clinic: ["clinic", 5], school: ["school", 5], university: ["school", 6], college: ["school", 6], kindergarten: ["school", 3],
  bus_station: ["bus_park", 8], marketplace: ["market", 7], townhall: ["office", 6], courthouse: ["office", 5], police: ["office", 4], embassy: ["office", 5],
}
const TOURISM = { hotel: ["hotel", 6], guest_house: ["hotel", 5], hostel: ["hotel", 4], motel: ["hotel", 4], apartment: ["hotel", 4] }
const PLACE = { city: ["city", 12], town: ["town", 10], suburb: ["area", 7], quarter: ["area", 6], neighbourhood: ["area", 6], village: ["village", 3], hamlet: ["village", 2], locality: ["area", 3] }
const STREETS = new Set(["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street", "service", "pedestrian", "road"])

/** A feature's name: the main name, else the English one. */
export function nameOf(tags) {
  const name = (tags?.name ?? tags?.["name:en"] ?? "").replace(/\s+/g, " ").trim()
  return name ? name.slice(0, 120) : undefined
}

/**
 * The search kind and importance of a node, way or relation, or undefined when customers wouldn't search for it.
 * Streets (named roads) only count as ways.
 */
export function kindOf(tags, isWay = false) {
  if (!tags || !nameOf(tags)) return undefined
  if (tags.place && PLACE[tags.place]) return PLACE[tags.place]
  if (tags.amenity === "place_of_worship") return [tags.religion === "muslim" ? "mosque" : "church", 4]
  if (tags.amenity && AMENITY[tags.amenity]) return AMENITY[tags.amenity]
  if (tags.public_transport === "station" || tags.highway === "bus_station") return ["bus_park", 8]
  if (tags.tourism && TOURISM[tags.tourism]) return TOURISM[tags.tourism]
  if (tags.shop === "mall") return ["mall", 6]
  if (tags.office || tags.government) return ["office", 5]
  if (tags.highway === "bus_stop" || tags.public_transport === "platform") return ["bus_stop", 3]
  if (isWay && tags.highway && STREETS.has(tags.highway)) return ["street", tags.highway === "service" ? 1 : 3]
  if (tags.building && tags.building !== "no") return ["building", 4]
  if (tags.leisure === "stadium" || tags.leisure === "park") return ["park", 5]
  return undefined
}

/**
 * The admin levels used for districts and sectors. In OpenStreetMap Rwanda's 30 districts are level 6 and its 416
 * sectors level 8 (provinces are level 4). The extract also holds areas of the neighbouring countries, so the counts
 * are higher than Rwanda's: the usual levels win whenever there are enough of them; only otherwise does a level
 * whose count fits Rwanda take their place.
 */
export function adminLevels(counts) {
  const pick = (low, high, preferred) =>
    counts[preferred] >= low ? preferred : (Object.keys(counts).find((level) => counts[level] >= low && counts[level] <= high) ?? (counts[preferred] ? preferred : undefined))
  return { district: pick(20, 40, "6"), sector: pick(300, 500, "8") }
}

/** Rwanda's own country outline (admin level 2), not a neighbour's. */
export function isRwanda(tags) {
  return tags["ISO3166-1"] === "RW" || tags["ISO3166-1:alpha2"] === "RW" || tags["name:en"] === "Rwanda" || tags.name === "Rwanda"
}

// ── Shapes ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Joins ways (lists of [lat, lng]) end to end into closed rings. Open leftovers are dropped. */
export function rings(ways) {
  const left = ways.filter((way) => way.length >= 2).map((way) => [...way])
  const out = []
  const same = (a, b) => a[0] === b[0] && a[1] === b[1]
  while (left.length) {
    let ring = left.shift()
    let grew = true
    while (!same(ring[0], ring[ring.length - 1]) && grew) {
      grew = false
      for (let i = 0; i < left.length; i += 1) {
        const way = left[i]
        const end = ring[ring.length - 1]
        if (same(way[0], end)) ring = ring.concat(way.slice(1))
        else if (same(way[way.length - 1], end)) ring = ring.concat([...way].reverse().slice(1))
        else if (same(way[way.length - 1], ring[0])) ring = way.concat(ring.slice(1))
        else if (same(way[0], ring[0])) ring = [...way].reverse().concat(ring.slice(1))
        else continue
        left.splice(i, 1)
        grew = true
        break
      }
    }
    if (ring.length >= 4 && same(ring[0], ring[ring.length - 1])) out.push(ring)
  }
  return out
}

/** A shape's box, for a quick check before the exact one. */
export function boxOf(ringList) {
  const box = [Infinity, Infinity, -Infinity, -Infinity]
  for (const ring of ringList) for (const [lat, lng] of ring) {
    box[0] = Math.min(box[0], lat)
    box[1] = Math.min(box[1], lng)
    box[2] = Math.max(box[2], lat)
    box[3] = Math.max(box[3], lng)
  }
  return box
}

/** Is the point inside the shape (even-odd over all rings, so holes work)? */
export function inside(lat, lng, shape) {
  const box = shape.box
  if (lat < box[0] || lng < box[1] || lat > box[2] || lng > box[3]) return false
  let hit = false
  for (const ring of shape.rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
      const [yi, xi] = ring[i]
      const [yj, xj] = ring[j]
      if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) hit = !hit
    }
  }
  return hit
}

/** A label point for a shape: the middle of its largest ring's points, else a point on that ring. */
export function labelPoint(ringList) {
  const largest = [...ringList].sort((a, b) => b.length - a.length)[0]
  if (!largest) return undefined
  const lat = largest.reduce((sum, p) => sum + p[0], 0) / largest.length
  const lng = largest.reduce((sum, p) => sum + p[1], 0) / largest.length
  const shape = { rings: ringList, box: boxOf(ringList) }
  return inside(lat, lng, shape) ? [lat, lng] : largest[Math.floor(largest.length / 2)]
}

/** Distance in metres between two points (good enough at Rwanda's size). */
export function metres(a, b) {
  const dLat = (a[0] - b[0]) * 111_320
  const dLng = (a[1] - b[1]) * 111_320 * Math.cos((a[0] * Math.PI) / 180)
  return Math.hypot(dLat, dLng)
}

/**
 * One row per place: a road split into many pieces becomes one street per name and sector (the piece in the
 * middle), and the same name and kind within 150 m (a node and its building) keeps the most important one.
 */
export function tidy(places) {
  const streets = new Map()
  const rest = []
  for (const place of places) {
    if (place.kind !== "street") {
      rest.push(place)
      continue
    }
    const key = `${place.name.toLowerCase()}|${place.area ?? ""}|${place.district ?? ""}`
    const list = streets.get(key) ?? []
    list.push(place)
    streets.set(key, list)
  }
  for (const list of streets.values()) {
    const lat = list.reduce((sum, p) => sum + p.lat, 0) / list.length
    const lng = list.reduce((sum, p) => sum + p.lng, 0) / list.length
    rest.push(list.reduce((best, p) => (metres([p.lat, p.lng], [lat, lng]) < metres([best.lat, best.lng], [lat, lng]) ? p : best)))
  }
  rest.sort((a, b) => b.rank - a.rank || a.id.localeCompare(b.id))
  const kept = []
  const byName = new Map()
  for (const place of rest) {
    const key = `${place.name.toLowerCase()}|${place.kind === "bus_stop" ? "stop" : "place"}`
    const near = (byName.get(key) ?? []).some((other) => metres([other.lat, other.lng], [place.lat, place.lng]) < 150)
    if (near) continue
    byName.set(key, [...(byName.get(key) ?? []), place])
    kept.push(place)
  }
  return kept
}

// ── The whole read ───────────────────────────────────────────────────────────────────────────────────────────

/** Every place customers may search for in a .osm.pbf file, with its sector (area) and district. */
export function readPlaces(data, log = () => {}) {
  const started = Date.now()
  const pass = (handlers) => {
    for (const block of pbfBlocks(data)) readBlock(block, handlers)
  }

  // Pass 1, relations: admin areas (districts, sectors, cells, villages) and named areas drawn as relations.
  const admin = []
  const relPlaces = []
  const wayNeeds = new Map() // way id -> "full" (every point, for admin shapes) or "ends" (first and middle point)
  pass({
    relation(id, members, tags) {
      if (!tags) return
      if (tags.boundary === "administrative" && tags.admin_level && nameOf(tags)) {
        const label = members.find((m) => m.type === "node" && (m.role === "label" || m.role === "admin_centre"))
        admin.push({ id, level: tags.admin_level, name: nameOf(tags), rwanda: tags.admin_level === "2" && isRwanda(tags), ways: members.filter((m) => m.type === "way").map((m) => ({ ref: m.ref, inner: m.role === "inner" })), label: label?.ref })
        return
      }
      const kind = tags.type === "multipolygon" ? kindOf(tags) : undefined
      if (kind) relPlaces.push({ id, name: nameOf(tags), kind, ways: members.filter((m) => m.type === "way").slice(0, 3).map((m) => m.ref) })
    },
  })
  const levelCounts = {}
  for (const area of admin) levelCounts[area.level] = (levelCounts[area.level] ?? 0) + 1
  const levels = adminLevels(levelCounts)
  log(`Admin areas by level: ${JSON.stringify(levelCounts)} -> districts at level ${levels.district ?? "?"}, sectors at level ${levels.sector ?? "?"}`)
  for (const area of admin) for (const way of area.ways) {
    const full = area.level === levels.district || area.level === levels.sector || area.rwanda
    if (full) wayNeeds.set(way.ref, "full")
    else if (!wayNeeds.has(way.ref)) wayNeeds.set(way.ref, "ends")
  }
  for (const place of relPlaces) for (const ref of place.ways) if (!wayNeeds.has(ref)) wayNeeds.set(ref, "ends")
  const labels = new Set(admin.map((area) => area.label).filter(Boolean))

  // Pass 2, ways: the admin and area outlines needed above, named streets, and named places drawn as ways.
  const wayRefs = new Map()
  const wayPlaces = []
  const nodeNeeds = new Set(labels)
  pass({
    way(id, refs, tags) {
      const need = wayNeeds.get(id)
      if (need) {
        const kept = need === "full" ? refs : [refs[0], refs[Math.floor(refs.length / 2)]]
        wayRefs.set(id, kept)
        for (const ref of kept) nodeNeeds.add(ref)
      }
      const kind = kindOf(tags, true)
      if (!kind) return
      // Streets: the middle point. Buildings and areas: up to 12 points around the outline, averaged.
      const step = Math.max(1, Math.floor(refs.length / 12))
      const points = kind[0] === "street" ? [refs[Math.floor(refs.length / 2)]] : refs.filter((_, i) => i % step === 0)
      for (const ref of points) nodeNeeds.add(ref)
      wayPlaces.push({ id, name: nameOf(tags), kind, points })
    },
  })

  // Pass 3, nodes: points for everything above, and named places that are single points.
  const coords = new Map()
  const nodePlaces = []
  pass({
    node(id, lat, lng, tags) {
      if (nodeNeeds.has(id)) coords.set(id, [lat, lng])
      const kind = tags && kindOf(tags)
      if (kind) nodePlaces.push({ id, name: nameOf(tags), kind, lat, lng })
    },
  })

  const average = (refs) => {
    const points = refs.map((ref) => coords.get(ref)).filter(Boolean)
    if (!points.length) return undefined
    return [points.reduce((sum, p) => sum + p[0], 0) / points.length, points.reduce((sum, p) => sum + p[1], 0) / points.length]
  }

  // Shapes for districts and sectors, to give every place its sector (area) and district.
  const shapeOf = (area) => {
    const outer = rings(area.ways.filter((w) => !w.inner).map((w) => (wayRefs.get(w.ref) ?? []).map((ref) => coords.get(ref)).filter(Boolean)))
    const holes = rings(area.ways.filter((w) => w.inner).map((w) => (wayRefs.get(w.ref) ?? []).map((ref) => coords.get(ref)).filter(Boolean)))
    const all = [...outer, ...holes]
    return all.length ? { name: area.name, rings: all, box: boxOf(all), outer } : undefined
  }
  // Rwanda only: districts and sectors whose middle is inside Rwanda's outline (the extract reaches into Uganda,
  // Tanzania, Burundi and the DR Congo). Without a country outline (small test files) every area is kept.
  const country = admin.filter((a) => a.rwanda).map(shapeOf).find(Boolean)
  const inRwanda = (point) => !country || (!!point && inside(point[0], point[1], country))
  const ownShape = (area) => {
    const shape = shapeOf(area)
    if (!shape) return undefined
    const middle = (area.label && coords.get(area.label)) || labelPoint(shape.outer)
    return inRwanda(middle) ? shape : undefined
  }
  const districts = admin.filter((a) => a.level === levels.district).map(ownShape).filter(Boolean)
  const sectors = admin.filter((a) => a.level === levels.sector).map(ownShape).filter(Boolean)
  log(`Shapes built: ${districts.length} districts, ${sectors.length} sectors${country ? " (inside Rwanda's outline)" : ""}`)
  const where = (lat, lng) => ({ district: districts.find((d) => inside(lat, lng, d))?.name, area: sectors.find((s) => inside(lat, lng, s))?.name })

  const places = []
  const add = (id, name, [kind, rank], point) => {
    if (!point) return
    const [lat, lng] = point
    const at = where(lat, lng)
    // Inside Rwanda only: when district shapes exist, a place outside all of them is across the border.
    if (districts.length && !at.district) return
    if (!inRwanda(point)) return
    places.push({ id, name, kind, rank, area: at.area && at.area !== name ? at.area : undefined, district: at.district, lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) })
  }
  for (const place of nodePlaces) add(`n${place.id}`, place.name, place.kind, [place.lat, place.lng])
  for (const place of wayPlaces) add(`w${place.id}`, place.name, place.kind, average(place.points))
  for (const place of relPlaces) add(`r${place.id}`, place.name, place.kind, average(place.ways.flatMap((ref) => wayRefs.get(ref) ?? [])))
  const adminKinds = { [levels.district]: ["district", 11], [levels.sector]: ["sector", 9] }
  for (const area of admin) {
    const kind = adminKinds[area.level] ?? (Number(area.level) === 9 ? ["cell", 5] : Number(area.level) === 10 ? ["village", 3] : undefined)
    if (!kind) continue
    const shape = kind[0] === "district" ? districts.find((d) => d.name === area.name) : kind[0] === "sector" ? sectors.find((s) => s.name === area.name) : undefined
    // A district or sector that is not one of Rwanda's (a neighbour's) is left out.
    if ((kind[0] === "district" || kind[0] === "sector") && !shape) continue
    const point = (area.label && coords.get(area.label)) || (shape ? labelPoint(shape.outer) : average(area.ways.flatMap((w) => wayRefs.get(w.ref) ?? [])))
    if (!point) continue
    if (kind[0] === "district") {
      places.push({ id: `r${area.id}`, name: area.name, kind: "district", rank: 11, district: area.name, lat: Number(point[0].toFixed(6)), lng: Number(point[1].toFixed(6)) })
      continue
    }
    add(`r${area.id}`, area.name, kind, point)
  }
  // Last guard, the same limits as the osm_places table: one bad row would stop the whole upload.
  const fits = (row) => row.lat >= -2.85 && row.lat <= -1.04 && row.lng >= 28.85 && row.lng <= 30.9 && row.name.length <= 120 && (row.area ?? "").length <= 80 && (row.district ?? "").length <= 80
  const outside = places.filter((row) => !fits(row)).length
  if (outside) log(`Left out ${outside} places outside Rwanda's box or with names too long`)
  const rows = tidy(places.filter(fits))
  const kinds = {}
  for (const row of rows) kinds[row.kind] = (kinds[row.kind] ?? 0) + 1
  log(`Read in ${((Date.now() - started) / 1000).toFixed(1)} s: ${rows.length} places ${JSON.stringify(kinds)}`)
  return rows
}

