// The jewel box: track distance field (compute), a one-time bake of the static surfaces into
// albedo / normal / material targets, and a per-frame lighting pass (velvet sheen, French-polished
// rosewood, gilt molding and Art Nouveau inlay, mother-of-pearl and ebony cartouches).

import type { Path } from '../sim/path';
import { SQUARE, type Field } from '../sim/tracks';
import { PEARL_R } from '../sim/path';
import type { Layout } from './layout';
import { ALL } from './wgsl';

export const SDF_EXTENT = 1.1;

const SDF_WGSL = /* wgsl */ `
struct Seg { a: vec2f, b: vec2f, info: vec4f };   // info: hidden, s0/L, s1/L, strand
struct SdfP { count: u32, res: u32, extent: f32, pad: f32 };
@group(0) @binding(0) var<storage, read> segs: array<Seg>;
@group(0) @binding(1) var outTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(2) var<uniform> P: SdfP;
@compute @workgroup_size(8, 8)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= P.res || gid.y >= P.res) { return; }
  let uv = (vec2f(gid.xy) + 0.5) / f32(P.res);
  let p = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0) * P.extent;
  var dv = 9.0; var dh = 9.0; var sv = 0.0; var st = 0.0;
  for (var i = 0u; i < P.count; i++) {
    let s = segs[i];
    let ab = s.b - s.a; let ap = p - s.a;
    let h = clamp(dot(ap, ab) / max(dot(ab, ab), 1e-9), 0.0, 1.0);
    let d = length(ap - ab * h);
    if (s.info.x > 0.5) { dh = min(dh, d); }
    else if (d < dv) { dv = d; sv = mix(s.info.y, s.info.z, h); st = s.info.w; }
  }
  textureStore(outTex, vec2i(gid.xy), vec4f(dv, dh, sv, st));
}
`;

const BAKE_WGSL = ALL + /* wgsl */ `
struct BakeU {
  ext: vec4f,     // x sdf extent, y pearl R
  lens: vec4f,    // path lengths, strands 0..3
  cartA: vec4f,   // cartouche A: centre xy (board), radii zw
  cartB: vec4f,
  misc: vec4f,    // x portrait, y compact (touch), zw field half-extents
};
@group(1) @binding(0) var sdf: texture_2d<f32>;
@group(1) @binding(1) var samp: sampler;
@group(1) @binding(2) var<uniform> B: BakeU;

struct VOut { @builtin(position) pos: vec4f };
@vertex fn vsFull(@builtin(vertex_index) vi: u32) -> VOut {
  let p = vec2f(f32((vi << 1u) & 2u), f32(vi & 2u));
  var o: VOut; o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0); return o;
}

fn sdfAt(b: vec2f) -> vec4f {
  let uv = vec2f(b.x, -b.y) / (2.0 * B.ext.x) + 0.5;
  return textureSampleLevel(sdf, samp, uv, 0.0);
}
fn sdRoundBox(p: vec2f, half: vec2f, r: f32) -> f32 {
  let q = abs(p) - half + r;
  return length(max(q, vec2f(0.0))) + min(max(q.x, q.y), 0.0) - r;
}
fn bump(x: f32, w: f32) -> f32 { let t = clamp(x / w, -1.0, 1.0); return sqrt(1.0 - t * t); }

// ---- velvet: capitonné cushion, the pressed groove, bridges over tunnels
const TUFT = 0.29;       // diamond pitch (board units)
const PUFF = 0.06;       // pillow height
fn tuftCell(b: vec2f) -> vec2f { return fract(vec2f(b.x + b.y, b.x - b.y) * 0.7071 / TUFT) - 0.5; }
/** 0..1: how high the pillow stands here (0 in the pleats and at the buttons). */
fn pillow(f: vec2f) -> f32 {
  let c = cos(PI * f.x) * cos(PI * f.y);
  return pow(max(c, 0.0), 0.8);
}
fn tuft(b: vec2f) -> f32 {
  let f = tuftCell(b);
  var h = PUFF * pillow(f);
  // the button pulls the fabric down hard at each diamond corner
  let corner = length(0.5 - abs(f));
  h -= PUFF * 0.35 * exp(-corner * corner / 0.006);
  // pleats: pinched folds running from button to button along the diamond edges
  let edge = min(0.5 - abs(f.x), 0.5 - abs(f.y));
  h -= PUFF * 0.12 * exp(-edge * edge / 0.002);
  // the fabric bags a little, never perfectly even
  h *= 0.85 + 0.3 * vnoise(b * 9.0);
  return h;
}
fn velvetHeight(b: vec2f) -> f32 {
  let R = B.ext.y;
  let s = sdfAt(b);
  let dv = s.x; let dh = s.y;
  let away = smoothstep(1.5 * R, 3.8 * R, dv) * smoothstep(1.6 * R, 3.4 * R, dh);
  var h = tuft(b) * away;
  // bridge: a raised velvet band over the hidden pass
  h += 0.34 * R * smoothstep(1.5 * R, 1.1 * R, dh);
  // groove: a round channel pressed into the velvet, with a soft raised lip
  let gr = 1.12 * R;
  h -= 0.55 * R * bump(dv, gr) * step(dv, gr);
  h += 0.06 * R * exp(-pow((dv - 1.42 * R) / (0.2 * R), 2.0));
  return h;
}

struct Out {
  @location(0) albedo: vec4f,  // rgb linear, a = clear-coat weight
  @location(1) normal: vec4f,  // xyz, w = kind / 4 (0 velvet, 1 wood, 2 gold, 3 nacre, 4 ebony)
  @location(2) mat: vec4f,     // roughness, sheen, cover (tunnel clip), cavity
};

// Knots and burl eyes: sparse points the grain swirls round. Returns (ring offset, eye, swirl).
fn knots(p: vec2f, density: f32, presence: f32) -> vec3f {
  let g = p * density;
  let cell = floor(g);
  var ringOff = 0.0; var eye = 0.0; var sw = 0.0;
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let c = cell + vec2f(f32(i), f32(j));
      if (hash12(c + 5.17) > presence) { continue; }
      let h = hash22(c + 1.3);
      let d = g - (c + 0.15 + 0.7 * h);
      let sz = mix(0.12 + 0.22 * hash12(c + 2.31), 0.07 + 0.13 * hash12(c + 2.31), step(6.0, density));
      let r = length(d);
      let infl = exp(-r * r / (sz * sz * 5.0));
      ringOff += infl * sz * 3.0 / (r + 0.06);
      eye = max(eye, exp(-r * r / (sz * sz * 0.06)));
      sw += infl * (h.x - 0.5) * 5.0;
    }
  }
  return vec3f(ringOff, eye, sw);
}

// Figured wood. u runs across the grain, v along it. burl 0 = figured rosewood (long grain with
// black streaks, swirls and the odd knot), 1 = burl (a crowd of eyes with the grain whorled round).
fn woodColor(u0: f32, v0: f32, burl: f32) -> vec3f {
  var p = vec2f(u0, v0);
  // swirl: rotate the grain locally by a slow noise field
  let ang = (fbm(p * vec2f(1.1, 0.5) + 7.0) - 0.5) * mix(1.6, 4.5, burl);
  let warp = vec2f(fbm(p * 1.7 + 3.1), fbm(p * 1.7 + 11.4)) - 0.5;
  p += warp * mix(0.18, 0.55, burl);
  let cs = cos(ang * 0.35); let sn = sin(ang * 0.35);
  p = vec2f(cs * p.x - sn * p.y, sn * p.x + cs * p.y);
  // burl eyes come in clusters
  let cluster = smoothstep(0.35, 0.65, fbm(p * 1.4 + 9.0));
  let k = knots(p, mix(2.2, 11.0, burl), mix(0.22, 0.25 + 0.5 * cluster, burl));
  let u = p.x; let v = p.y;
  // growth rings: flat-sawn cathedral arches, pulled tight round each knot
  let arch = v * 0.55 - 1.4 * u * u + 0.35 * sin(v * 1.7 + u * 2.0);
  let freq = mix(30.0, 15.0, burl);
  let t = arch * freq + fbm(p * vec2f(1.3, 2.0)) * 7.0 + k.x * mix(5.0, 4.0, burl) + k.z + fbm(vec2f(u * 6.0, v * 30.0)) * 0.9;
  let ring = 0.5 + 0.5 * sin(t);
  let late = smoothstep(0.6, 1.0, ring) * mix(0.75, 0.5, burl);   // the dense latewood line of each ring
  // palette: deep chocolate to rosewood red to honey, drifting over the panel
  let dark = vec3f(0.03, 0.008, 0.005);
  let red = vec3f(0.15, 0.038, 0.016);
  let honey = vec3f(0.33, 0.14, 0.045);
  let drift = fbm(p * 0.7 + 21.0);
  let warm = fbm(p * 1.6 + 4.0);
  var c = mix(red, honey, smoothstep(0.35, 0.75, drift) * (0.55 + 0.45 * burl));
  c = mix(c, c * vec3f(1.15, 0.8, 0.7), smoothstep(0.4, 0.7, warm));   // redder patches
  c = mix(c, dark, late);
  c *= 0.8 + 0.3 * smoothstep(0.1, 0.9, ring);
  // cloudy figure: darker and lighter drifts that ignore the rings
  let cloud = fbm(p * 3.2 + 13.0);
  c *= mix(1.0, 0.6 + 0.8 * cloud, 0.4 + 0.4 * burl);
  // black streaks following the grain (rosewood's ink lines)
  let streak = smoothstep(0.6, 0.72, fbm(vec2f(t * 0.045, u * 2.5 + 5.0)));
  c = mix(c, vec3f(0.012, 0.004, 0.003), streak * (0.8 - 0.5 * burl));
  // knots: a dark eye with a lighter halo where the grain crowds round it
  c = mix(c, honey * 1.25, smoothstep(0.15, 0.6, k.x * 0.25) * (1.0 - k.y) * 0.35);
  c = mix(c, vec3f(0.018, 0.006, 0.004), k.y * 0.92);
  // burl: speckle of tiny pin knots
  let pins = smoothstep(0.8, 0.95, vnoise(p * 55.0)) * burl * (0.3 + 0.7 * cluster);
  c = mix(c, dark, pins * 0.8);
  // pores along the grain
  let pores = vnoise(vec2f(u * 4.0 + k.x, v * 700.0));
  c *= 0.84 + 0.16 * smoothstep(0.25, 0.6, pores);
  return c;
}

// distance to a logarithmic spiral volute centred at c: r = a e^(k th)
fn sdVolute(p: vec2f, c: vec2f, a: f32, k: f32, turns: f32, flip: f32) -> f32 {
  let q = (p - c) * vec2f(flip, 1.0);
  let rho = max(length(q), 1e-5);
  let th = atan2(q.y, q.x);
  var d = 1e9;
  for (var i = -1; i < 3; i++) {
    let t = th + TAU * f32(i);
    if (t < 0.0 || t > TAU * turns) { continue; }
    d = min(d, abs(rho - a * exp(k * t)));
  }
  return d;
}

// Art Nouveau whiplash: a sine stem from the cartouche out to a curling volute, mirrored.
fn flourish(p: vec2f, cart: vec4f, horiz: bool) -> f32 {
  var q = p - cart.xy;
  var rx = cart.z; var ry = cart.w;
  if (!horiz) { q = vec2f(q.y, -q.x); rx = cart.w; ry = cart.z; }
  let sx = sign(q.x);
  q.x = abs(q.x);
  let x0 = rx * 1.03; let len = rx * 0.55;
  var d = 1e9;
  if (q.x > x0 && q.x < x0 + len) {
    let u = (q.x - x0) / len;
    let y = ry * 0.32 * sin(u * PI * 1.15) * (1.0 - 0.3 * u);
    let slope = ry * 0.32 * PI * 1.15 / len * cos(u * PI * 1.15);
    d = abs(q.y - y) / sqrt(1.0 + slope * slope);
    let y2 = -ry * 0.22 * sin(u * PI) * (1.0 - u);
    d = min(d, abs(q.y - y2) * 1.1);
  }
  let vc = vec2f(x0 + len + ry * 0.02, ry * 0.02);
  d = min(d, sdVolute(q, vc, ry * 0.055, 0.32, 1.65, 1.0));
  d = min(d, length(q - vec2f(x0 + len * 0.45, -ry * 0.38)) - ry * 0.05);
  return d;
}

@fragment fn fsBake(v: VOut) -> Out {
  let px = v.pos.xy;
  let b = boardOfPixel(px);
  let R = B.ext.y;
  let e = 1.25 / F.board.z;     // ~1 px in board units
  let aa = 1.0 / F.board.z;
  var o: Out;
  var sdBoard = sdRoundBox(b, B.misc.zw, 0.09);
  // touch: no frame. The velvet runs to the screen's edges, with the plaque set into it (cartA) and a
  // gilt line along the aim dial's edge (cartB: the dial's rect)
  var plaqueShade = 1.0;
  if (B.misc.y > 0.5) {
    sdBoard = -1.0;
    let c = B.cartA;
    if (c.z > 0.0) {
      let rr = min(c.z, c.w) * 0.85;
      let dp = sdRoundBox(b - c.xy, c.zw, rr);
      let rimW = 0.0085;
      if (dp < rimW) {
        let ex = vec2f(e, 0.0); let ey = vec2f(0.0, e);
        let g = normalize(vec2f(sdRoundBox(b + ex - c.xy, c.zw, rr) - sdRoundBox(b - ex - c.xy, c.zw, rr),
                                sdRoundBox(b + ey - c.xy, c.zw, rr) - sdRoundBox(b - ey - c.xy, c.zw, rr)) + vec2f(1e-6));
        if (dp > -rimW) {
          // a rounded gilt rim
          let t = dp / rimW;
          o.albedo = vec4f(vec3f(1.0, 0.74, 0.34) * (0.9 + 0.1 * vnoise(px * 0.3)), 0.0);
          o.normal = vec4f(normalize(vec3f(g * t * 1.1, sqrt(max(0.05, 1.0 - t * t)))), 2.0 / 4.0);
          o.mat = vec4f(0.22, 0.0, 0.0, 0.85 + 0.15 * (1.0 - abs(t)));
          return o;
        }
        // a thin band of mother-of-pearl, then ebony (the strip is slim: the text needs the room)
        var alb = vec3f(0.012, 0.008, 0.007) * (0.8 + 0.4 * vnoise(b * vec2f(40.0, 300.0)));
        var kind = 4.0; var rough = 0.3;
        if (dp > -rimW - 0.006) { alb = vec3f(0.28, 0.27, 0.3) * (0.6 + 0.6 * fbm(b * 90.0)); kind = 3.0; rough = 0.18; }
        o.albedo = vec4f(alb, 1.0);
        o.normal = vec4f(0.0, 0.0, 1.0, kind / 4.0);
        o.mat = vec4f(rough, 0.0, 0.0, 1.0);
        return o;
      }
      // the plaque's soft shadow on the velvet
      plaqueShade = 0.45 + 0.55 * smoothstep(0.0, 0.05, dp - rimW);
    }
  }

  if (sdBoard < 0.0) {
    // ----------------------------------------------------------------- velvet
    let s = sdfAt(b);
    let dv = s.x; let dh = s.y;
    let h0 = velvetHeight(b);
    let hx = velvetHeight(b + vec2f(e, 0.0));
    let hy = velvetHeight(b + vec2f(0.0, e));
    var n = normalize(vec3f(-(hx - h0) / e, -(hy - h0) / e, 1.0));
    // pile: fine fibres catch the light in tiny random directions
    let fib = vec2f(vnoise(px * 0.9) - 0.5, vnoise(px * 0.9 + 17.0) - 0.5);
    n = normalize(n + vec3f(fib * 0.18, 0.0));
    let crush = fbm(b * 7.0);
    var alb = vec3f(0.11, 0.004, 0.013) * (0.85 + 0.3 * crush);
    let inGroove = 1.0 - smoothstep(0.9 * R, 1.15 * R, dv);
    alb *= 1.0 - 0.35 * inGroove;
    var kind = 0.0; var rough = 0.4; var sheen = 0.75 + 0.5 * crush; var coat = 0.0;
    var cav = 1.0 - 0.45 * inGroove;
    // deep shade in the pleats and round the buttons, full light on the crowns of the pillows
    let tf = tuftCell(b);
    let awayT = smoothstep(1.5 * R, 3.8 * R, dv) * smoothstep(1.6 * R, 3.4 * R, dh);
    let pl = pillow(tf);
    cav *= mix(1.0, 0.3 + 0.7 * sqrt(pl), awayT);
    sheen *= mix(1.0, 0.2 + 0.9 * pl, awayT);
    // twisted gold cord piping along both edges of the visible groove
    let L = B.lens[min(i32(s.w + 0.5), 3)];
    let cordC = 1.25 * R; let cordW = 0.1 * R;
    let cd = dv - cordC;
    let twist = sin((s.z * L) * TAU / (0.42 * R) + cd / cordW * 2.4);
    let cordMask = (1.0 - smoothstep(cordW - aa, cordW + aa, abs(cd))) * smoothstep(1.2 * R, 2.0 * R, dh + 0.0);
    // bridge outline cord
    let bd = dh - 1.5 * R;
    let bMask = (1.0 - smoothstep(cordW * 0.8 - aa, cordW * 0.8 + aa, abs(bd))) * smoothstep(1.0 * R, 1.25 * R, dv);
    let gold = max(cordMask, bMask);
    if (gold > 0.0) {
      let isCord = cordMask >= bMask;
      let ga = clamp(select(bd / (cordW * 0.8), cd / cordW, isCord), -1.0, 1.0);
      // direction across the cord: the gradient of the distance field (outward from the track)
      let ex = vec2f(e * 2.0, 0.0); let ey = vec2f(0.0, e * 2.0);
      let ch = select(1, 0, isCord);
      let dg = vec2f(sdfAt(b + ex)[ch] - sdfAt(b - ex)[ch], sdfAt(b + ey)[ch] - sdfAt(b - ey)[ch]);
      let across = normalize(dg + vec2f(1e-6));
      let alongT = vec2f(-across.y, across.x);
      // round profile across the cord, twisted bumps along it
      let tw = select(0.0, twist, isCord);
      let cn = normalize(vec3f(across * ga * 0.8 + alongT * tw * 0.12, sqrt(max(0.05, 1.0 - ga * ga))));
      n = normalize(mix(n, cn, gold));
      alb = mix(alb, vec3f(0.95, 0.66, 0.28) * (0.9 + 0.1 * tw), gold);
      kind = select(kind, 2.0, gold > 0.5);
      rough = mix(rough, 0.38, gold);
      cav = mix(cav, 0.85 + 0.15 * (1.0 - abs(tw)), gold);
    }
    // gilt buttons sunk at the diamond corners
    let fc = tf - sign(tf) * 0.5;            // from the nearest corner
    let away = smoothstep(1.9 * R, 4.0 * R, dv) * smoothstep(1.9 * R, 3.6 * R, dh);
    let br = length(fc) * TUFT;
    let bR = 0.0125;
    if (br < bR && away > 0.5) {
      let t = br / bR;
      let dir = vec2f(fc.x + fc.y, fc.x - fc.y) * 0.7071;   // back to board axes
      let bn = normalize(vec3f(normalize(dir + 1e-6) * t * 0.85, sqrt(max(0.0, 1.0 - t * t * 0.72))));
      n = bn; alb = vec3f(1.0, 0.72, 0.32); kind = 2.0; rough = 0.2; cav = 0.75 + 0.25 * (1.0 - t);
    } else if (br < bR * 1.9 && away > 0.5) {
      cav *= 0.55 + 0.45 * smoothstep(bR, bR * 1.9, br);   // the fabric folds into the button
    }
    let cover = 1.0 - smoothstep(1.15 * R, 1.35 * R, dh);
    cav *= plaqueShade;
    // touch: a gilt line where the aim dial begins, with a shadow on the board's side
    if (B.misc.y > 0.5 && B.cartB.z > 0.0) {
      let c = B.cartB;
      let dd = select(c.x - c.z - b.x, b.y - (c.y + c.w), B.misc.x > 0.5);   // from the dial's edge, > 0 on the board
      cav *= 0.6 + 0.4 * smoothstep(0.0, 0.035, dd);
      let w = 0.0026;
      let gl = 1.0 - smoothstep(w - aa, w + aa, abs(dd));
      if (gl > 0.0) {
        let gn = select(vec2f(-1.0, 0.0), vec2f(0.0, 1.0), B.misc.x > 0.5);
        n = normalize(mix(n, vec3f(gn * clamp(dd / w, -1.0, 1.0) * 0.8, 1.0), gl));
        alb = mix(alb, vec3f(1.0, 0.73, 0.33), gl);
        kind = select(kind, 2.0, gl > 0.5); rough = mix(rough, 0.28, gl); sheen *= 1.0 - gl;
      }
    }
    o.albedo = vec4f(alb, coat);
    o.normal = vec4f(n, kind / 4.0);
    o.mat = vec4f(rough, sheen, cover, cav);
    return o;
  }

  if (sdBoard < 0.05) {
    // ----------------------------------------------------------------- gilt molding
    let t = sdBoard / 0.05;                 // 0 at the velvet, 1 at the wood
    let prof = (t - 0.5) * 2.0;
    let g = normalize(vec2f(select(0.0, sign(b.x), abs(b.x) > abs(b.y) - 0.0), select(0.0, sign(b.y), abs(b.y) >= abs(b.x))) + b * 0.001);
    let along = select(b.x, b.y, abs(b.x) > abs(b.y));
    // bead-and-reel on the outer half, a plain rounded torus on the inner half
    var beads = 0.0;
    if (t > 0.55) { beads = 0.5 + 0.5 * cos(along * TAU / 0.032); }
    let slope = prof * 0.9 + (beads - 0.5) * 0.35 * step(0.55, t);
    let n = normalize(vec3f(g * slope, 1.0));
    let alb = vec3f(1.0, 0.74, 0.34) * (0.9 + 0.1 * vnoise(px * 0.3));
    let cav = 1.0 - 0.6 * smoothstep(0.0, 0.12, -abs(t - 0.55) + 0.08);
    o.albedo = vec4f(alb, 0.0);
    o.normal = vec4f(n, 2.0 / 4.0);
    o.mat = vec4f(0.2 + 0.1 * beads, 0.0, 0.0, cav);
    return o;
  }

  // ------------------------------------------------------------------- rosewood, stringing, inlay
  let W = F.screen.x; let H = F.screen.y;
  let edgePx = min(min(px.x, W - px.x), min(px.y, H - px.y));
  let dEdge = edgePx / F.board.z;
  let FW = 0.075;
  var n = vec3f(0.0, 0.0, 1.0);
  var alb: vec3f;
  var u: f32; var vv: f32;
  if (dEdge < FW) {
    // frame member, mitred: the grain runs along the nearest screen edge
    let dx = min(px.x, W - px.x); let dy = min(px.y, H - px.y);
    if (dx < dy) { u = b.y; vv = dx / F.board.z + 5.0; } else { u = b.x; vv = dy / F.board.z + 9.0; }
    alb = woodColor(u * 0.8, vv, 0.0);
    // rounded outer edge
    let r = clamp(1.0 - dEdge / 0.02, 0.0, 1.0);
    var dir = vec2f(0.0);
    if (dx < dy) { dir = vec2f(select(1.0, -1.0, px.x < W * 0.5), 0.0); } else { dir = vec2f(0.0, select(-1.0, 1.0, px.y < H * 0.5)); }
    n = normalize(vec3f(-dir * r * 1.2, 1.0));
  } else {
    // bookmatched burl veneer
    u = abs(b.x) * 0.9; vv = b.y * 0.9 + 3.0;
    if (B.misc.x < 0.5) { u = abs(b.y) * 0.9; vv = b.x * 0.9 + 3.0; }
    alb = woodColor(u, vv, 1.0);
  }
  var kind = 1.0; var rough = 0.42; var coat = 1.0; var cav = 1.0;
  // the molding casts a soft occlusion onto the wood
  cav *= 0.55 + 0.45 * smoothstep(0.05, 0.13, sdBoard);
  var goldW = 0.0;
  // double stringing around the board
  goldW = max(goldW, 1.0 - smoothstep(0.0028 - aa, 0.0028 + aa, abs(sdBoard - 0.085)));
  goldW = max(goldW, 1.0 - smoothstep(0.0018 - aa, 0.0018 + aa, abs(sdBoard - 0.1)));
  // the frame's inner gilt line
  goldW = max(goldW, 1.0 - smoothstep(0.003 - aa, 0.003 + aa, abs(dEdge - FW)));
  // cartouches: an ebony plaque with a gilt rim and a band of mother-of-pearl
  var nacre = 0.0; var ebony = 0.0;
  for (var i = 0; i < 2; i++) {
    let c = select(B.cartB, B.cartA, i == 0);
    if (c.z <= 0.0) { continue; }
    // desktop: an oval cartouche; touch: a long rounded panel along the strip
    var dpx = (length((b - c.xy) / c.zw) - 1.0) * min(c.z, c.w);      // approx distance in board units
    if (B.misc.y > 0.5) { dpx = sdRoundBox(b - c.xy, c.zw, min(c.z, c.w) * 0.85); }
    goldW = max(goldW, 1.0 - smoothstep(0.006 - aa, 0.006 + aa, abs(dpx)));
    goldW = max(goldW, 1.0 - smoothstep(0.0018 - aa, 0.0018 + aa, abs(dpx + 0.03)));
    if (dpx < -0.008 && dpx > -0.02) { nacre = 1.0; }
    if (dpx <= -0.02) { ebony = 1.0; }
    if (B.misc.y < 0.5) {
      let fl = flourish(b, c, B.misc.x > 0.5);
      goldW = max(goldW, 1.0 - smoothstep(0.004 - aa, 0.004 + aa, fl));
    }
  }
  if (ebony > 0.0) {
    alb = vec3f(0.012, 0.008, 0.007) * (0.8 + 0.4 * vnoise(b * vec2f(40.0, 300.0)));
    kind = 4.0; rough = 0.3; coat = 1.0;
  }
  if (nacre > 0.0) {
    alb = vec3f(0.28, 0.27, 0.3) * (0.6 + 0.6 * fbm(b * 90.0));
    kind = 3.0; rough = 0.18; coat = 1.0;
  }
  if (goldW > 0.0) {
    alb = mix(alb, vec3f(1.0, 0.73, 0.33), goldW);
    if (goldW > 0.5) { kind = 2.0; rough = 0.26; coat = 0.0; }
  }
  o.albedo = vec4f(alb, coat);
  o.normal = vec4f(n, kind / 4.0);
  o.mat = vec4f(rough, 0.0, 0.0, cav);
  return o;
}
`;

const LIGHT_WGSL = ALL + /* wgsl */ `
struct Glow { pos: vec4f, col: vec4f };   // board xy, height z, w radius; rgb, intensity
struct GlowU { g: array<Glow, 6>, count: vec4u };
@group(1) @binding(0) var tA: texture_2d<f32>;
@group(1) @binding(1) var tN: texture_2d<f32>;
@group(1) @binding(2) var tM: texture_2d<f32>;
@group(1) @binding(3) var<uniform> G: GlowU;

struct VOut { @builtin(position) pos: vec4f };
@vertex fn vsFull(@builtin(vertex_index) vi: u32) -> VOut {
  let p = vec2f(f32((vi << 1u) & 2u), f32(vi & 2u));
  var o: VOut; o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0); return o;
}

fn lightVelvet(N: vec3f, L: vec3f, col: vec3f, alb: vec3f, sheen: f32) -> vec3f {
  let V = vec3f(0.0, 0.0, 1.0);
  let NdL = dot(N, L);
  let wrap = max((NdL + 0.35) / 1.35, 0.0);
  let H = normalize(V + L);
  let NdV = max(N.z, 1e-3);
  let sh = D_Charlie(max(dot(N, H), 0.0), 0.38) * V_Neubelt(NdV, max(NdL, 0.0)) * max(NdL, 0.0);
  let sheenCol = vec3f(1.0, 0.22, 0.28) * 0.55;
  // asperity scattering: velvet glows where it turns away from the eye
  let rim = pow(1.0 - NdV, 2.2) * max(NdL + 0.2, 0.0) * 0.9;
  return col * (alb * wrap / PI + sheenCol * sheen * (sh + rim));
}

fn shadePoint(kind: i32, N: vec3f, L: vec3f, col: vec3f, alb: vec3f, rough: f32, coat: f32, sheen: f32) -> vec3f {
  let V = vec3f(0.0, 0.0, 1.0);
  if (kind == 0) { return lightVelvet(N, L, col, alb, sheen); }
  let NdL = max(dot(N, L), 0.0);
  if (kind == 2) { return col * specGGX(N, V, L, alb, rough); }
  var c = col * alb * NdL / PI;
  if (kind == 3) {
    let film = 0.5 + 0.5 * cos(TAU * (vec3f(0.0, 0.33, 0.67) + dot(N.xy, vec2f(3.0, 2.0)) + rough * 9.0));
    c += col * specGGX(N, V, L, vec3f(0.08), 0.25) * (0.5 + film);
  }
  c += col * specGGX(N, V, L, vec3f(0.04), select(rough, 0.07, coat > 0.5)) * max(coat, 0.3);
  return c;
}

@fragment fn fsLight(v: VOut) -> @location(0) vec4f {
  let ip = vec2i(v.pos.xy);
  let A = textureLoad(tA, ip, 0);
  let Nk = textureLoad(tN, ip, 0);
  let M = textureLoad(tM, ip, 0);
  let N = normalize(Nk.xyz);
  let kind = i32(round(Nk.w * 4.0));
  let b = boardOfPixel(v.pos.xy);
  let alb = A.rgb; let coat = A.a;
  let rough = M.x; let sheen = M.y; let cav = M.w;
  let V = vec3f(0.0, 0.0, 1.0);
  var c = vec3f(0.0);
  // the show window's pinlights along the top of the field: the cushions' upper slopes catch them and
  // the lower ones fall into shade, and the light thins toward the bottom of the box. Then a faint
  // bounce from below.
  // (on the gilt, a moulding facing up the field would gather all five reflections into one glaring
  // band, so the pinlights touch the metal more lightly)
  let bp = vec3f(b, 0.0);
  let onMetal = select(1.0, 0.35, kind == 2);
  for (var k = 0; k < PIN_N; k++) {
    let pl = pinLight(k, bp);
    c += shadePoint(kind, N, pl.xyz, PIN_COL[k] * pl.w * onMetal, alb, rough, coat, sheen);
  }
  c += shadePoint(kind, N, normalize(F.fill.xyz), F.fillCol.rgb * F.fill.w, alb, rough, coat, sheen);
  // the wandering spell light
  let sp = vec3f(F.spell.xy - b, F.spell.z);
  let sd2 = dot(sp, sp);
  c += shadePoint(kind, N, normalize(sp), F.spellCol.rgb * F.spell.w / (1.0 + sd2 * 6.0), alb, rough, coat, sheen);
  // local glows: the goal vortices, the clasp
  for (var i = 0u; i < G.count.x; i++) {
    let g = G.g[i];
    let lp = vec3f(g.pos.xy - b, g.pos.z);
    let d2 = dot(lp, lp);
    let fall = g.col.w / (1.0 + d2 / (g.pos.w * g.pos.w));
    c += shadePoint(kind, N, normalize(lp), g.col.rgb * fall, alb, rough, coat, sheen);
  }
  // reflections of the atelier
  let Rv = reflect(-V, N);
  if (kind == 2) {
    c += envColor(Rv, rough) * F_Schlick(alb, N.z) * 0.9;
  } else if (kind == 0) {
    // the velvet's ambient is the dim room, stronger from the top of the field (never from the eye)
    c += alb * roomLight(N) * 0.55;
  } else {
    c += alb * envColor(N, 0.95) * 0.5;
    let fr = 0.04 + 0.96 * pow(1.0 - N.z, 5.0);
    c += envColor(Rv, select(rough, 0.06, coat > 0.5)) * fr * max(coat, 0.25);
    if (kind == 3) {
      let film = 0.5 + 0.5 * cos(TAU * (vec3f(0.0, 0.33, 0.67) + fbm(b * 30.0) * 2.0 + F.time.x * 0.02));
      c += envColor(Rv, 0.3) * film * 0.35;
    }
  }
  c *= cav;
  return vec4f(c, 1.0);
}
`;

export interface BoardTargets { albedo: GPUTexture; normal: GPUTexture; mat: GPUTexture }

export class Board {
  private device: GPUDevice;
  private sdfPipe: GPUComputePipeline;
  private bakePipe: GPURenderPipeline;
  private lightPipe: GPURenderPipeline;
  private sdfTex: GPUTexture | null = null;
  private sdfRes: number;
  private sdfRes0: number;
  private bakeU: GPUBuffer;
  glowU: GPUBuffer;
  private sampler: GPUSampler;
  targets: BoardTargets | null = null;
  private lightBG: GPUBindGroup | null = null;
  private lens = [1, 1, 1, 1];
  dirty = true;

  constructor(device: GPUDevice, private frameBGL: GPUBindGroupLayout, hdrFormat: GPUTextureFormat, depthFormat: GPUTextureFormat, mobile: boolean) {
    this.device = device;
    this.sdfRes = this.sdfRes0 = mobile ? 512 : 768;
    this.sdfPipe = device.createComputePipeline({
      label: 'track-sdf', layout: 'auto',
      compute: { module: device.createShaderModule({ label: 'sdf', code: SDF_WGSL }), entryPoint: 'main' },
    });
    const bakeMod = device.createShaderModule({ label: 'board-bake', code: BAKE_WGSL });
    const bakeBGL = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      ],
    });
    this.bakePipe = device.createRenderPipeline({
      label: 'board-bake',
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameBGL, bakeBGL] }),
      vertex: { module: bakeMod, entryPoint: 'vsFull' },
      fragment: { module: bakeMod, entryPoint: 'fsBake', targets: [{ format: 'rgba16float' }, { format: 'rgba16float' }, { format: 'rgba8unorm' }] },
      primitive: { topology: 'triangle-list' },
    });
    const lightMod = device.createShaderModule({ label: 'board-light', code: LIGHT_WGSL });
    const lightBGL = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'unfilterable-float' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'unfilterable-float' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
      ],
    });
    (this as any)._lightBGL = lightBGL;
    (this as any)._bakeBGL = bakeBGL;
    this.lightPipe = device.createRenderPipeline({
      label: 'board-light',
      layout: device.createPipelineLayout({ bindGroupLayouts: [frameBGL, lightBGL] }),
      vertex: { module: lightMod, entryPoint: 'vsFull' },
      fragment: { module: lightMod, entryPoint: 'fsLight', targets: [{ format: hdrFormat }] },
      depthStencil: { format: depthFormat, depthWriteEnabled: false, depthCompare: 'always' },
      primitive: { topology: 'triangle-list' },
    });
    this.bakeU = device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.glowU = device.createBuffer({ size: 6 * 32 + 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.sampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
  }

  /** New track: rebuild the distance field. */
  /** The field the track was laid out on, and the extent its distance field covers. */
  private field: Field = SQUARE;
  private sdfExt = SDF_EXTENT;

  setTrack(paths: Path[], field: Field = SQUARE, edgeToEdge = false) {
    this.field = field;
    // edge to edge (touch), the velvet runs past the field to the screen's edges: the distance field
    // reaches far enough that past it nothing is near the track, at the same density as on the square
    const base = Math.max(field.hx, field.hy) + 0.1;
    this.sdfExt = edgeToEdge ? base + 0.3 : base;
    const res = Math.min(1024, Math.ceil((this.sdfRes0 * this.sdfExt) / base / 8) * 8);
    if (res !== this.sdfRes) { this.sdfRes = res; }
    const d = this.device;
    const segs: number[] = [];
    paths.forEach((p, si) => {
      this.lens[si] = p.length;
      const step = 0.016;
      const n = Math.max(2, Math.ceil(p.length / step));
      for (let i = 0; i < n; i++) {
        const s0 = (p.length * i) / n, s1 = (p.length * (i + 1)) / n;
        const [ax, ay] = p.pos(s0), [bx, by] = p.pos(s1);
        const hidden = p.cover((s0 + s1) / 2) >= 1 ? 1 : 0;
        segs.push(ax, ay, bx, by, hidden, s0 / p.length, s1 / p.length, si);
      }
    });
    const buf = d.createBuffer({ size: segs.length * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    d.queue.writeBuffer(buf, 0, new Float32Array(segs));
    const P = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    const pd = new ArrayBuffer(16);
    new Uint32Array(pd, 0, 2).set([segs.length / 8, this.sdfRes]);
    new Float32Array(pd, 8, 1)[0] = this.sdfExt;
    d.queue.writeBuffer(P, 0, pd);
    this.sdfTex?.destroy();
    this.sdfTex = d.createTexture({
      label: 'track-sdf', size: [this.sdfRes, this.sdfRes], format: 'rgba16float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
    });
    const bg = d.createBindGroup({
      layout: this.sdfPipe.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: buf } }, { binding: 1, resource: this.sdfTex.createView() }, { binding: 2, resource: { buffer: P } }],
    });
    const enc = d.createCommandEncoder({ label: 'sdf' });
    const pass = enc.beginComputePass();
    pass.setPipeline(this.sdfPipe);
    pass.setBindGroup(0, bg);
    pass.dispatchWorkgroups(Math.ceil(this.sdfRes / 8), Math.ceil(this.sdfRes / 8));
    pass.end();
    d.queue.submit([enc.finish()]);
    buf.destroy();
    P.destroy();
    this.dirty = true;
  }

  /** Re-bake the static surfaces at canvas resolution (after a resize or a new track). */
  bake(enc: GPUCommandEncoder, frameBG: GPUBindGroup, L: Layout) {
    const d = this.device;
    if (!this.sdfTex) return;
    const W = L.W, H = L.H;
    if (!this.targets || this.targets.albedo.width !== W || this.targets.albedo.height !== H) {
      if (this.targets) for (const t of Object.values(this.targets)) t.destroy();
      const mk = (label: string, format: GPUTextureFormat) => d.createTexture({
        label, size: [W, H], format, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      this.targets = { albedo: mk('board-albedo', 'rgba16float'), normal: mk('board-normal', 'rgba16float'), mat: mk('board-mat', 'rgba8unorm') };
      this.matV = this.targets.mat.createView();
      this.lightBG = d.createBindGroup({
        layout: (this as any)._lightBGL,
        entries: [
          { binding: 0, resource: this.targets.albedo.createView() },
          { binding: 1, resource: this.targets.normal.createView() },
          { binding: 2, resource: this.targets.mat.createView() },
          { binding: 3, resource: { buffer: this.glowU } },
        ],
      });
    }
    // cartouches in the HUD compartments (board units)
    const cart = (r: { x: number; y: number; w: number; h: number }) => {
      const cx = (r.x + r.w / 2 - L.cx) / L.k, cy = (L.cy - (r.y + r.h / 2)) / L.k;
      const rx = (r.w / L.k) * (L.portrait ? 0.22 : 0.36), ry = (r.h / L.k) * (L.portrait ? 0.3 : 0.12);
      const ok = r.w / L.k > 0.25 && r.h / L.k > 0.16;
      return ok ? [cx, cy, rx, ry] : [0, 0, 0, 0];
    };
    // touch: one long ebony plaque in the plaque strip (no flourishes), nothing on the dial
    const plaque = (r: { x: number; y: number; w: number; h: number }) => {
      const cx = (r.x + r.w / 2 - L.cx) / L.k, cy = (L.cy - (r.y + r.h / 2)) / L.k;
      return L.portrait ? [cx, cy, (r.w / L.k) * 0.485, (r.h / L.k) * 0.46] : [cx, cy, (r.w / L.k) * 0.45, Math.min(r.h * 0.3, r.w * 1.6) / L.k];
    };
    const u = new Float32Array(20);
    u.set([this.sdfExt, PEARL_R, 0, 0], 0);
    u.set(this.lens, 4);
    // touch: the aim dial's rect (centre, half extents), for the gilt line along its edge
    const dialRect = (r: { x: number; y: number; w: number; h: number } | null) => {
      if (!r || r.w < 1 || r.h < 1) return [0, 0, 0, 0];
      return [(r.x + r.w / 2 - L.cx) / L.k, (L.cy - (r.y + r.h / 2)) / L.k, r.w / 2 / L.k, r.h / 2 / L.k];
    };
    u.set(L.compact ? plaque(L.hud[0]) : cart(L.hud[0]), 8);
    u.set(L.compact ? dialRect(L.dial) : cart(L.hud[1]), 12);
    u.set([L.portrait ? 1 : 0, L.compact ? 1 : 0, this.field.hx, this.field.hy], 16);
    d.queue.writeBuffer(this.bakeU, 0, u);
    const bg = d.createBindGroup({
      layout: (this as any)._bakeBGL,
      entries: [{ binding: 0, resource: this.sdfTex.createView() }, { binding: 1, resource: this.sampler }, { binding: 2, resource: { buffer: this.bakeU } }],
    });
    const pass = enc.beginRenderPass({
      label: 'board-bake',
      colorAttachments: [this.targets.albedo, this.targets.normal, this.targets.mat].map((t) => ({
        view: t.createView(), loadOp: 'clear' as const, storeOp: 'store' as const, clearValue: { r: 0, g: 0, b: 0, a: 0 },
      })),
    });
    pass.setPipeline(this.bakePipe);
    pass.setBindGroup(0, frameBG);
    pass.setBindGroup(1, bg);
    pass.draw(3);
    pass.end();
    this.dirty = false;
  }

  /** Light the baked board into the HDR target (first draw of the frame). */
  draw(pass: GPURenderPassEncoder, frameBG: GPUBindGroup) {
    if (!this.lightBG) return;
    pass.setPipeline(this.lightPipe);
    pass.setBindGroup(0, frameBG);
    pass.setBindGroup(1, this.lightBG);
    pass.draw(3);
  }

  private matV: GPUTextureView | null = null;
  /** The material target (its z channel is the tunnel cover mask), stable until the next resize. */
  matView(): GPUTextureView | null { return this.matV; }
}
