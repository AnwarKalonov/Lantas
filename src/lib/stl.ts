/**
 * STL reader for the side Workbench.
 *
 * Both binary and ASCII STL files become a flat list of triangle vertices.
 * The viewer only ever needs positions; normals are flat face normals that we
 * compute while drawing. A very large print file is cut to a readable number
 * of triangles so the panel stays responsive, and the real count is kept.
 */

export interface StlBounds {
  min: [number, number, number];
  max: [number, number, number];
  center: [number, number, number];
  size: [number, number, number];
}

export interface StlMesh {
  /** xyz per vertex, 9 floats per triangle. */
  positions: Float32Array;
  /** Triangles held in `positions` (may be fewer than `triangleCount`). */
  drawnTriangles: number;
  /** Triangles in the source file. */
  triangleCount: number;
  truncated: boolean;
  format: "ascii" | "binary";
  bounds: StlBounds;
}

/** The viewer caps geometry here; bigger models still show, just simplified. */
export const MAX_VIEW_TRIANGLES = 140_000;

function boundsOf(positions: Float32Array): StlBounds {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) {
    return { min: [-1, -1, -1], max: [1, 1, 1], center: [0, 0, 0], size: [2, 2, 2] };
  }
  return {
    min: [minX, minY, minZ],
    max: [maxX, maxY, maxZ],
    center: [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2],
    size: [maxX - minX, maxY - minY, maxZ - minZ],
  };
}

function looksBinary(bytes: Uint8Array): number | null {
  if (bytes.length < 84) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint32(80, true);
  if (count === 0) return bytes.length === 84 ? 0 : null;
  const expected = 84 + count * 50;
  if (bytes.length === expected || (bytes.length > expected && bytes.length - expected < 2)) return count;
  // Some exporters add a few trailing bytes. Accept a close match, but not a
  // text file that happens to contain a large 32-bit word.
  if (bytes.length > 84 && bytes.length < expected && expected - bytes.length < 4) return count;
  return null;
}

function parseBinary(bytes: Uint8Array, count: number): StlMesh {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const keep = Math.min(count, MAX_VIEW_TRIANGLES);
  const positions = new Float32Array(keep * 9);
  let out = 0;
  for (let tri = 0; tri < keep; tri++) {
    // 12 bytes normal, 36 bytes vertices, 2 bytes attribute count.
    let offset = 84 + tri * 50 + 12;
    for (let i = 0; i < 9; i++) {
      positions[out++] = view.getFloat32(offset, true);
      offset += 4;
    }
  }
  return {
    positions,
    drawnTriangles: keep,
    triangleCount: count,
    truncated: keep < count,
    format: "binary",
    bounds: boundsOf(positions),
  };
}

function parseAscii(bytes: Uint8Array): StlMesh {
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const values: number[] = [];
  const re = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
  const limit = MAX_VIEW_TRIANGLES * 3;
  let triangles = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(text))) {
    triangles++;
    if (values.length < limit * 3) {
      values.push(Number(match[1]), Number(match[2]), Number(match[3]));
    }
  }
  // A malformed block may contain a partial triangle.
  const keepTriangles = Math.floor(values.length / 9);
  const positions = new Float32Array(keepTriangles * 9);
  positions.set(values.slice(0, keepTriangles * 9));
  const realTriangles = Math.max(triangles / 3, keepTriangles);
  const total = Number.isFinite(realTriangles) ? Math.max(keepTriangles, Math.round(realTriangles)) : keepTriangles;
  return {
    positions,
    drawnTriangles: keepTriangles,
    triangleCount: total,
    truncated: total > keepTriangles,
    format: "ascii",
    bounds: boundsOf(positions),
  };
}

export function parseStl(input: Uint8Array | ArrayBuffer | string): StlMesh {
  const bytes =
    typeof input === "string"
      ? new TextEncoder().encode(input)
      : input instanceof Uint8Array
        ? input
        : new Uint8Array(input);
  if (bytes.length === 0) throw new Error("This STL file is empty.");

  const binaryCount = looksBinary(bytes);
  const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(0, Math.min(512, bytes.length)));
  const asciiHint = /^\s*solid\b/i.test(head) && /facet\s+normal/i.test(head.slice(0, 4096));

  if (binaryCount !== null && !(asciiHint && binaryCount > 2_000_000)) {
    if (binaryCount === 0) {
      return {
        positions: new Float32Array(),
        drawnTriangles: 0,
        triangleCount: 0,
        truncated: false,
        format: "binary",
        bounds: boundsOf(new Float32Array()),
      };
    }
    return parseBinary(bytes, binaryCount);
  }
  if (!asciiHint && /^\s*solid\b/i.test(head)) {
    // ASCII without the usual facet marker: still try text parsing.
    const mesh = parseAscii(bytes);
    if (mesh.drawnTriangles > 0) return mesh;
  }
  if (asciiHint) {
    const mesh = parseAscii(bytes);
    if (mesh.drawnTriangles > 0) return mesh;
  }
  // A binary file whose header starts with "solid" and weird byte length.
  if (bytes.length >= 84) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = view.getUint32(80, true);
    if (count > 0 && 84 + count * 50 <= bytes.length + 4) return parseBinary(bytes, count);
  }
  throw new Error("Lantas could not read this file as an STL model.");
}

/** File extension helper for the Workbench tab types. */
export function isStlName(name: string): boolean {
  return /\.stl$/i.test(name);
}
