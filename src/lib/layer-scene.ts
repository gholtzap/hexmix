import { contrast, foregroundForSurface, roles, type Palette, type Role } from "./palette.ts";

type RGB = [number, number, number];
type Matrix = Float32Array<ArrayBuffer>;
type Point = [number, number, number];
/** An area of the screen, in pixels. */
export type Box = { left: number; top: number; right: number; bottom: number };

/** The sheets from the bottom of the stack to the top. */
export const sheetRoles: readonly Role[] = ["background", "secondary", "primary", "accent", "text"];

export const clamp = (x: number, low = 0, high = 1) => Math.min(high, Math.max(low, x));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** How far x is from a to b, from 0 to 1. */
export const between = (x: number, a: number, b: number) => clamp((x - a) / (b - a));
export const smooth = (t: number) => t * t * t * (t * (6 * t - 15) + 10);
export const settle = (t: number) => 1 - (1 - t) ** 4;

export const toRGB = (hex: string) => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255) as RGB;
export const toHex = (color: readonly number[]) => `#${color.map(v => Math.round(clamp(v) * 255).toString(16).padStart(2, "0")).join("")}`;

// Matrices are 4 by 4, column first.
const matrix = (values: number[]) => new Float32Array(values);
const multiply = (a: Matrix, b: Matrix) => {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r]! += a[k * 4 + r]! * b[c * 4 + k]!;
  return out;
};
const chain = (first: Matrix, ...rest: Matrix[]) => rest.reduce(multiply, first);
const move = (x: number, y: number, z: number) => matrix([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, y, z, 1]);
const scale = (s: number) => matrix([s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0, 0, 0, 0, 1]);
const rotateX = (a: number) => { const c = Math.cos(a), s = Math.sin(a); return matrix([1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, 0, 0, 1]); };
const rotateZ = (a: number) => { const c = Math.cos(a), s = Math.sin(a); return matrix([c, s, 0, 0, -s, c, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); };
const perspective = (angle: number, aspect: number, near: number, far: number) => {
  const t = 1 / Math.tan(angle / 2);
  return matrix([t / aspect, 0, 0, 0, 0, t, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0]);
};
/** Where a point lands on the screen, from -1 to 1. */
const project = (m: Matrix, [x, y, z]: Point) => {
  const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
  return [(m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / w, (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / w] as const;
};

/** Whether a sheet, given by its corners in order, reaches into a box. */
function touches(corners: readonly (readonly [number, number])[], box: Box) {
  const others = [[box.left, box.top], [box.right, box.top], [box.right, box.bottom], [box.left, box.bottom]] as const;
  const sides = corners.map(([x, y], i) => { const [nextX, nextY] = corners[(i + 1) % corners.length]!; return [y - nextY, nextX - x] as const; });
  // Two shapes without dents are apart when a straight line fits between them, along one of their sides.
  return ![[1, 0] as const, [0, 1] as const, ...sides].some(([a, b]) => {
    const one = corners.map(([x, y]) => x * a + y * b), other = others.map(([x, y]) => x * a + y * b);
    return Math.max(...one) < Math.min(...other) || Math.max(...other) < Math.min(...one);
  });
}

// A sheet is drawn slightly larger than the site, so its cut edge stays smooth.
const MARGIN = 0.01;
const sheetVertex = `#version 300 es
in vec2 p;uniform mat4 m;uniform float aspect,bend,margin;out vec2 uv;
void main(){uv=(p-.5)*(1.+2.*margin)+.5;
gl_Position=m*vec4((uv.x-.5)*aspect,.5-uv.y,bend*(sin(uv.x*3.1416)*.5+sin(uv.y*2.4+uv.x*1.7)*.35),1.);}`;

// The two textures hold how much of each color a pixel has. A: text, primary, secondary. B: accent, text on primary, text on secondary. The rest is background.
// Apart, each sheet is a piece of printing film: solid ink where the color is full, and dots, at an angle of its own, where it is partial.
const sheetFragment = `#version 300 es
precision highp float;
uniform sampler2D A,B;uniform vec3 c[7];uniform int role;uniform float apart,solid,aspect,screen;uniform vec2 light;in vec2 uv;out vec4 o;
vec3 paint(vec3 a,vec3 b){float rest=max(0.,1.-a.r-a.g-a.b-b.r-b.g-b.b);return c[0]*a.r+c[1]*rest+c[2]*a.g+c[3]*a.b+c[4]*b.r+c[5]*b.g+c[6]*b.b;}
// Drops the faint traces that image compression leaves, which a dark background would show.
vec3 clean(vec3 v){float low=role==5?.02:.055;return clamp((v-low)/(1.-2.*low),0.,1.);}
float inkOf(vec3 a,vec3 b){return clamp(role==0?a.r+b.g+b.b:role==2?a.g:role==3?a.b:b.r,0.,1.);}
float noise(vec2 q){return fract(52.9829189*fract(dot(q,vec2(.06711056,.00583715))))-.5;}
float marks(vec2 q){vec2 d=min(q,vec2(aspect,1.)-q)-.045;float r=length(d);vec2 l=1.-smoothstep(vec2(.4),vec2(1.2),abs(d)/fwidth(q));
return max(max(l.x,l.y)*step(r,.024),1.-smoothstep(.4,1.2,abs(r-.013)/fwidth(r)));}
float dots(vec2 q,float amount){float t=screen;vec2 g=mat2(cos(t),-sin(t),sin(t),cos(t))*q*96.;float w=max(length(fwidth(g)),.001);
vec2 k=cos(g*6.2831853);float level=.5-.25*(k.x+k.y);float spot=smoothstep(level-w*1.1-.02,level+w*1.1+.02,amount)*step(.03,amount);return mix(spot,amount,smoothstep(.28,.5,w));}
void main(){
vec2 q=vec2(uv.x*aspect,uv.y),h=vec2(aspect,1.)*.5,e=abs(q-h)-h;
float d=max(e.x,e.y),px=max(fwidth(q.x),fwidth(q.y)),inside=1.-smoothstep(-px*.5,px*.5,d);
if(inside<=0.)discard;
vec3 a=clean(texture(A,uv).rgb),b=clean(texture(B,uv).rgb);
if(role==5){o=vec4(paint(a,b),1.)*inside*solid;return;}
float edge=(1.-smoothstep(px*.5,px*1.5,abs(d+px)))*apart,mark=marks(q)*apart,grain=noise(gl_FragCoord.xy)/255.;
// Light from one lamp, which slides over the film as the pointer moves.
float band=dot(uv-.5,normalize(vec2(1.,.55)))-light.x*.7-.12,sheen=(exp(-band*band*26.)*.055+.012+.02*(1.-uv.y))*apart;
if(role==1){o=vec4(c[1]+sheen*.6+(edge*.26+mark*.3)*apart+grain,1.)*inside;return;}
vec3 color=role==0?mix((a.r*c[0]+b.g*c[5]+b.b*c[6])/max(inkOf(a,b),.001),c[0],step(.001,apart)):c[role];
float ink=inkOf(a,b);
if(apart<=0.){o=vec4(color,1.)*ink*inside;return;}
float printed=mix(ink,ink>.93?1.:dots(q,ink),role==0?0.:apart);
vec4 film=vec4(color*.075+.012,.2)*apart;
vec4 sheet=vec4(color,1.)*printed*mix(1.,.96,apart);sheet+=film*(1.-sheet.a);
sheet.rgb+=sheen*mix(1.,.55,printed)+grain*apart;
o=mix(sheet,vec4(mix(color,vec3(1.),.12),1.),max(edge*.62,mark*.75))*inside;
}`;

const pause = (time = 0) => new Promise<void>(done => setTimeout(done, time));

/** Builds the drawing program. The graphics card may need a while, so the page stays free in the meantime. */
async function program(gl: WebGL2RenderingContext) {
  const parallel = gl.getExtension("KHR_parallel_shader_compile"), built = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, sheetVertex], [gl.FRAGMENT_SHADER, sheetFragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(built, shader);
  }
  gl.bindAttribLocation(built, 0, "p");
  gl.linkProgram(built);
  while (parallel && !gl.isContextLost() && !gl.getProgramParameter(built, parallel.COMPLETION_STATUS_KHR)) await pause(8);
  if (!gl.getProgramParameter(built, gl.LINK_STATUS)) throw new Error(gl.getAttachedShaders(built)?.map(shader => gl.getShaderInfoLog(shader)).join("\n") || "The layers can't be drawn");
  return built;
}

function grid(gl: WebGL2RenderingContext, across: number, down: number) {
  const points: number[] = [], order: number[] = [];
  for (let y = 0; y <= down; y++) for (let x = 0; x <= across; x++) points.push(x / across, y / down);
  for (let y = 0; y < down; y++) for (let x = 0; x < across; x++) { const i = y * (across + 1) + x; order.push(i, i + 1, i + across + 1, i + 1, i + across + 2, i + across + 1); }
  gl.bindVertexArray(gl.createVertexArray());
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(order), gl.STATIC_DRAW);
  return order.length;
}

/** The colors the shader needs: the five roles, then text on primary and on secondary. */
function inks(colors: readonly RGB[]) {
  const [text, , primary, secondary] = colors.map(toHex);
  const on = (surface: string) => contrast(text!, surface) >= 4.5 ? text! : foregroundForSurface(text!, surface);
  return new Float32Array([...colors, toRGB(on(primary!)), toRGB(on(secondary!))].flat());
}

export type SceneState = {
  /** Each role's color now, in the order of `roles`. */
  colors: readonly RGB[];
  /** 0 when the site is whole, 1 when its sheets are apart. */
  apart: number;
  /** 0 at the start of the page, 1 once the finished site has landed. */
  landed: number;
  spread: number;
  /** For each sheet, the color it leaves for, and how far along the change is, from 0 to 1. */
  swaps: readonly { next: RGB; turn: number }[];
  pointer: readonly [number, number];
  /** Lines of text that the sheets must stay clear of on a wide screen. */
  texts: readonly Box[];
  /** The room each label needs beside the left corner of its sheet, or 0 when no labels show. */
  labelWidth: number;
  narrow: boolean;
  /** On a narrow screen, how far down the middle of the stack sits, from 0 to 1. */
  middle: number;
};

/** Draws a sample site as one sheet per color role. Each sheet's color can change at any time. */
export async function createLayerScene(canvas: HTMLCanvasElement, source: string) {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true, failIfMajorPerformanceCaveat: true });
  if (!gl) throw new Error("WebGL 2 isn't available");
  // The browser decodes both halves away from the page, so nothing waits for them.
  const file = await (await fetch(source)).blob();
  const whole = await createImageBitmap(file), width = whole.width, height = whole.height / 2, aspect = width / height;
  whole.close();
  const halves = await Promise.all([0, 1].map(half => createImageBitmap(file, 0, half * height, width, height, { premultiplyAlpha: "none", colorSpaceConversion: "none" })));
  const sharper = gl.getExtension("EXT_texture_filter_anisotropic");
  for (const [unit, half] of halves.entries()) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, half);
    half.close();
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (sharper) gl.texParameterf(gl.TEXTURE_2D, sharper.TEXTURE_MAX_ANISOTROPY_EXT, 8);
    await pause();
  }
  const sheet = await program(gl), count = grid(gl, 40, 26);
  const at = Object.fromEntries(["m", "aspect", "bend", "margin", "A", "B", "c", "role", "apart", "solid", "screen", "light"].map(name => [name, gl.getUniformLocation(sheet, name)]));
  gl.useProgram(sheet);
  gl.uniform1i(at.A!, 0); gl.uniform1i(at.B!, 1); gl.uniform1f(at.aspect!, aspect);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);

  // The steepest the sheets get as the pointer moves.
  const tilts = [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]] as const;
  const pose = (screen: number, x: number, y: number, size: number, apart: number, pointer: readonly [number, number]) =>
    chain(perspective(0.5, screen, 0.05, 20), move(x, y, -1 / Math.tan(0.25) / 2), rotateX((-1.02 + pointer[1] * 0.1) * apart), rotateZ((0.6 + pointer[0] * 0.12) * apart), scale(size));
  const widest = 1.12;
  const checked = new WeakMap<readonly Box[], { width: number; height: number; labelWidth: number; give: number }>();
  /** Where the stack stands on a wide screen. `give` moves it out of the way of the text and makes it smaller. */
  const stand = (screen: number, give: number) => ({ x: screen * (0.215 + 0.08 * give), y: -0.05 - 0.05 * give, size: Math.min(0.74, screen / aspect * 0.5) * (1 - 0.2 * give) });
  /** Finds the smallest step aside that keeps every sheet and its label clear of the text, however the stack tilts. */
  const giveWay = (texts: readonly Box[], width: number, height: number, labelWidth: number) => {
    const known = checked.get(texts);
    if (known?.width === width && known.height === height && known.labelWidth === labelWidth) return known.give;
    const clear = (give: number) => {
      const { x, y, size } = stand(width / height, give);
      return tilts.every(tilt => sheetRoles.every((_, k) => {
        const sheet = chain(pose(width / height, x, y, size, 1, tilt), move(0, 0, (k - 2) * 0.19 * widest));
        const corners = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([across, down]) => { const [left, top] = project(sheet, [across * aspect * 0.51, down * 0.51, 0]); return [(left / 2 + 0.5) * width, (0.5 - top / 2) * height] as const; });
        // The label stands left of the fourth corner.
        const [edge, middle] = corners[3]!, start = edge - labelWidth, label = [[start, middle - 20], [edge, middle - 20], [edge, middle + 20], [start, middle + 20]] as const;
        return (!labelWidth || start >= 12) && texts.every(text => !touches(corners, text) && !(labelWidth && touches(label, text)));
      }));
    };
    let give = 0;
    while (give < 2.4 && !clear(give)) give += 0.04;
    checked.set(texts, { width, height, labelWidth, give });
    return give;
  };

  /** Draws one frame. Returns where each sheet's left corner is, in pixels. */
  const draw = ({ colors, apart, landed, spread, pointer, swaps, texts, labelWidth, narrow, middle }: SceneState, sharpness = 2) => {
    const boxWidth = canvas.clientWidth, boxHeight = canvas.clientHeight, density = Math.min(devicePixelRatio || 1, sharpness);
    const w = Math.round(boxWidth * density), h = Math.round(boxHeight * density);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // The site is as wide as it can be while leaving room for the headline, the labels and the toolbar.
    const screen = w / h, fit = screen / aspect, stack = stand(screen, narrow ? 0 : giveWay(texts, boxWidth, boxHeight, labelWidth));
    const whole = narrow ? fit * 0.92 : Math.min(0.76, fit * 0.82);
    const size = mix(narrow ? fit * 0.78 : stack.size, whole, landed);
    const x = narrow ? 0 : mix(stack.x, 0, landed);
    const y = narrow ? mix(0.5 - middle, -0.02, landed) : mix(stack.y, 0, landed);
    const base = pose(screen, x, y, size, apart, pointer);
    const gap = (narrow ? 0.17 : 0.19) * spread * apart, separate = between(apart, 0, 0.25);

    const paint = (role: number, m: Matrix, { margin = MARGIN, bend = 0, solid = 1 } = {}) => {
      gl.uniformMatrix4fv(at.m!, false, m);
      gl.uniform1i(at.role!, role); gl.uniform1f(at.margin!, margin); gl.uniform1f(at.bend!, bend); gl.uniform1f(at.solid!, solid);
      gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
    };
    gl.uniform3fv(at.c!, inks(colors));
    gl.uniform1f(at.apart!, separate);
    gl.uniform2f(at.light!, pointer[0], pointer[1]);

    const labels = sheetRoles.map((role, k) => {
      const index = roles.indexOf(role), { next, turn } = swaps[k]!, height = (k - 2) * gap;
      const place = (x: number, y: number, z: number) => chain(base, move(x * apart, y * apart, height + z * apart));
      const film = (m: Matrix, color?: RGB) => {
        if (color) gl.uniform3fv(at.c!, inks(colors.map((old, i) => i === index ? color : old)));
        // Every ink has its own dot angle, as in print, so the dots of two sheets never line up.
        gl.uniform1f(at.screen!, [0, 0.26, 0.79, 1.31, 0][k]!);
        paint(index, m, { bend: k ? 0.02 * apart : 0 });
      };
      if (apart > 0.002 || !k) {
        // The old sheet is pulled away along its text. The new one follows from the other side, where the palettes are, so neither passes behind the headline.
        const leaving = between(turn, 0, 0.62) ** 2, coming = 1 - settle(between(turn, 0.24, 1));
        if (leaving < 1) film(place(leaving * 2.3, 0, leaving * 0.12));
        if (turn > 0.24) film(place(-coming * 2.1, 0, coming * 0.1), next);
        if (turn > 0) gl.uniform3fv(at.c!, inks(colors));
      }
      const [cornerX, cornerY] = project(place(0, 0, 0), [-aspect / 2, 0.5, 0]);
      return { cornerX: (cornerX / 2 + 0.5) * boxWidth, cornerY: (0.5 - cornerY / 2) * boxHeight };
    });
    // The whole site, in its exact colors, covers the sheets once they meet.
    const solid = 1 - between(apart, 0, 0.1);
    if (solid > 0) {
      const swapped = colors.map((color, i) => { const swap = swaps[sheetRoles.indexOf(roles[i]!)]!; return swap.turn > 0.5 ? swap.next : color; });
      gl.uniform3fv(at.c!, inks(swapped));
      paint(5, chain(base, move(0, 0, 2 * gap)), { solid });
    }
    return labels;
  };
  /** Resolves once everything asked for so far is really on the canvas. The page stays free while it waits. */
  const finish = async () => {
    const drawn = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    while (drawn && gl.clientWaitSync(drawn, 0, 0) === gl.TIMEOUT_EXPIRED) await pause(4);
    gl.deleteSync(drawn);
  };
  // Without a graphics card, the processor draws every pixel, which holds up the page.
  const names = gl.getExtension("WEBGL_debug_renderer_info"), software = /swiftshader|llvmpipe|software|basic render/i.test(String(gl.getParameter(names ? names.UNMASKED_RENDERER_WEBGL : gl.RENDERER)));
  return { draw, finish, software };
}
