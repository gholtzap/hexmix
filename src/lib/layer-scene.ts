import { contrast, foregroundForSurface, roles, type Palette, type Role } from "./palette.ts";

type RGB = [number, number, number];
type Matrix = Float32Array<ArrayBuffer>;
type Point = [number, number, number];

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

// A sheet is drawn larger than the site, by this much on each side, to leave room for its glow.
const MARGIN = 0.16;
const sheetVertex = `#version 300 es
in vec2 p;uniform mat4 m;uniform float aspect,bend,margin;out vec2 uv;
void main(){uv=(p-.5)*(1.+2.*margin)+.5;
gl_Position=m*vec4((uv.x-.5)*aspect,.5-uv.y,bend*(sin(uv.x*3.1416)*.5+sin(uv.y*2.4+uv.x*1.7)*.35),1.);}`;

// The two textures hold how much of each color a pixel has. A: text, primary, secondary. B: accent, text on primary, text on secondary. The rest is background.
const sheetFragment = `#version 300 es
precision highp float;
uniform sampler2D A,B;uniform vec3 c[7];uniform int role;uniform float apart,glowing,solid,aspect;in vec2 uv;out vec4 o;
vec3 paint(vec3 a,vec3 b){float rest=max(0.,1.-a.r-a.g-a.b-b.r-b.g-b.b);return c[0]*a.r+c[1]*rest+c[2]*a.g+c[3]*a.b+c[4]*b.r+c[5]*b.g+c[6]*b.b;}
// Drops the faint traces that image compression leaves, which a dark background would show.
vec3 clean(vec3 v){float low=role==5?.02:.055;return clamp((v-low)/(1.-2.*low),0.,1.);}
float inkOf(vec3 a,vec3 b){return clamp(role==0?a.r+b.g+b.b:role==2?a.g:role==3?a.b:b.r,0.,1.);}
float noise(vec2 q){return fract(52.9829189*fract(dot(q,vec2(.06711056,.00583715))))-.5;}
void soft(vec2 q,float radius,float level,out vec3 a,out vec3 b){a=vec3(0.);b=vec3(0.);
for(int i=0;i<10;i++){float t=float(i)*2.39996,r=sqrt((float(i)+.5)/10.)*radius;vec2 s=clamp(q+vec2(cos(t)/aspect,sin(t))*r,.004,.996);a+=textureLod(A,s,level).rgb;b+=textureLod(B,s,level).rgb;}a/=10.;b/=10.;}
float marks(vec2 q){vec2 d=min(q,vec2(aspect,1.)-q)-.045;float r=length(d);vec2 l=1.-smoothstep(vec2(.5),vec2(1.4),abs(d)/fwidth(q));
return max(max(l.x,l.y)*step(r,.026),1.-smoothstep(.5,1.4,abs(r-.015)/fwidth(r)));}
void main(){
vec2 q=vec2(uv.x*aspect,uv.y),h=vec2(aspect,1.)*.5,e=abs(q-h)-h;
float outside=length(max(e,0.)),d=outside+min(max(e.x,e.y),0.),px=max(fwidth(q.x),fwidth(q.y));
float inside=1.-smoothstep(-px*.5,px*.5,d),grain=noise(gl_FragCoord.xy)/255.;
if(role==6){vec3 a,b;soft(vec2(uv.x,mix(uv.y,.8,.75)),.34,6.,a,b);vec3 light=max(paint(a,b)-c[1],0.);float fall=exp(-outside*5.5)*smoothstep(.5,.1,outside)*smoothstep(-.15,.75,uv.y);o=vec4(light*fall*solid+grain*fall,0.);return;}
if(inside<=0.&&(apart<=0.||role==5)){discard;}
vec3 a=clean(texture(A,uv).rgb),b=clean(texture(B,uv).rgb);
if(role==5){o=vec4(paint(a,b),1.)*inside*solid;return;}
vec3 color=role==0?mix((a.r*c[0]+b.g*c[5]+b.b*c[6])/max(inkOf(a,b),.001),c[0],step(.001,apart)):c[role];
float line=1.-smoothstep(px*.6,px*1.7,abs(d+px*1.2));
float tube=(exp(-abs(d)*70.)*.42+exp(-abs(d)*17.)*.16)*smoothstep(${MARGIN.toFixed(2)},.05,outside)*glowing;
vec3 hot=mix(color,vec3(1.),.35);
if(role==1){vec3 x,y;soft(uv,.10,4.4,x,y);vec3 lit=c[1]+max(paint(x,y)-c[1],0.)*.34*apart;vec3 edge=mix(c[1],c[0],.42);
o=vec4(mix(lit,edge,max(line*.8,marks(q)*.55)*apart)+grain,1.)*inside+vec4(c[0]*tube*.22*apart*(1.-inside),0.);return;}
float ink=inkOf(a,b);
if(apart<=0.){o=vec4(color,1.)*ink*inside;return;}
vec3 x,y;soft(uv,.05,3.6,x,y);float near=inkOf(x,y);soft(uv,.14,5.,x,y);float far=inkOf(x,y);
float body=mix(ink,pow(ink,.6),apart),glow=(near*.34+far*.30)*(role==0?.45:1.);
vec4 film=vec4(color*.045,.13)*apart;
vec4 sheet=vec4(mix(color,hot,ink*.22*apart),1.)*body*mix(1.,.94,apart);sheet+=film*(1.-sheet.a);
float trim=max(line,marks(q)*.85)*apart;sheet=mix(sheet,vec4(hot,1.),trim);
o=sheet*inside+vec4(color*(glow*glowing*inside*(1.-body*.75)+tube)*apart+grain*apart,0.);
}`;

function program(gl: WebGL2RenderingContext) {
  const built = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, sheetVertex], [gl.FRAGMENT_SHADER, sheetFragment]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(built, shader);
  }
  gl.bindAttribLocation(built, 0, "p");
  gl.linkProgram(built);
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
  pointer: readonly [number, number];
  /** For each sheet, how far it is slid out and how far it is lifted. */
  slides: readonly number[];
  lifts: readonly number[];
  /** Milliseconds, or null to hold still. */
  time: number | null;
  narrow: boolean;
  /** On a narrow screen, how far down the middle of the stack sits, from 0 to 1. */
  middle: number;
};

/** Draws a sample site as one sheet per color role. Each sheet's color can change at any time. */
export async function createLayerScene(canvas: HTMLCanvasElement, source: string) {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true });
  if (!gl) throw new Error("WebGL 2 isn't available");
  const image = new Image();
  image.src = source;
  await image.decode();
  const width = image.naturalWidth, height = image.naturalHeight / 2, aspect = width / height;
  const sharper = gl.getExtension("EXT_texture_filter_anisotropic");
  const part = document.createElement("canvas");
  part.width = width; part.height = height;
  const pen = part.getContext("2d")!;
  for (const unit of [0, 1]) {
    pen.drawImage(image, 0, -unit * height);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, part);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (sharper) gl.texParameterf(gl.TEXTURE_2D, sharper.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  }
  const sheet = program(gl), count = grid(gl, 40, 26);
  const at = Object.fromEntries(["m", "aspect", "bend", "margin", "A", "B", "c", "role", "apart", "glowing", "solid"].map(name => [name, gl.getUniformLocation(sheet, name)]));
  gl.useProgram(sheet);
  gl.uniform1i(at.A!, 0); gl.uniform1i(at.B!, 1); gl.uniform1f(at.aspect!, aspect);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.clearColor(0, 0, 0, 0);

  /** Draws one frame. Returns where each sheet's label goes, in pixels. */
  return function draw({ colors, apart, landed, spread, pointer, slides, lifts, time, narrow, middle }: SceneState) {
    const boxWidth = canvas.clientWidth, boxHeight = canvas.clientHeight, density = Math.min(devicePixelRatio || 1, narrow ? 2.5 : 2);
    const w = Math.round(boxWidth * density), h = Math.round(boxHeight * density);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.clear(gl.COLOR_BUFFER_BIT);

    // The site is as wide as it can be while leaving room for the headline, the labels and the toolbar.
    const screen = w / h, fit = screen / aspect, angle = 0.5;
    const whole = narrow ? fit * 0.92 : Math.min(0.76, fit * 0.82);
    const stacked = narrow ? fit * 0.78 : Math.min(0.74, fit * 0.5);
    const first = narrow ? whole * 0.92 : Math.min(0.86, fit * 0.62);
    const size = mix(mix(first, stacked, apart), whole, landed);
    const x = narrow ? 0 : mix(mix(screen * 0.2, screen * 0.215, apart), 0, landed);
    const y = narrow ? mix(0.5 - middle, -0.02, landed) : mix(-0.05, 0, landed);
    const base = chain(perspective(angle, screen, 0.05, 20), move(x, y, -1 / Math.tan(angle / 2) / 2), rotateX((-1.02 + pointer[1] * 0.1) * apart), rotateZ((0.6 + pointer[0] * 0.12) * apart), scale(size));
    const gap = (narrow ? 0.17 : 0.19) * spread * apart, separate = between(apart, 0, 0.25);

    const paint = (role: number, m: Matrix, { margin = MARGIN, bend = 0, solid = 1 } = {}) => {
      gl.uniformMatrix4fv(at.m!, false, m);
      gl.uniform1i(at.role!, role); gl.uniform1f(at.margin!, margin); gl.uniform1f(at.bend!, bend); gl.uniform1f(at.solid!, solid);
      gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
    };
    gl.uniform3fv(at.c!, inks(colors));
    gl.uniform1f(at.apart!, separate);
    // Sheets that are close together add up their light, so each gives less.
    gl.uniform1f(at.glowing!, apart ** 2);
    paint(6, chain(base, move(0, 0, -2 * gap - 0.04)), { margin: 0.5, solid: mix(0.5, 0.62, apart) });

    const labels = sheetRoles.map((role, k) => {
      const float = time === null ? 0 : Math.sin(time / 1500 + k * 0.9) * 0.007 * apart;
      const m = chain(base, move((slides[k]! + lifts[k]! * 0.05) * apart, 0, (k - 2) * gap + lifts[k]! * 0.05 * apart + float));
      if (apart > 0.002 || !k) paint(roles.indexOf(role), m, { bend: k ? 0.02 * apart * (1 + Math.sin((time ?? 0) / 1900 + k)) : 0 });
      const [left, top] = project(m, [narrow ? -aspect / 2 : aspect / 2, -0.5, 0]);
      return { x: (left / 2 + 0.5) * boxWidth, y: (0.5 - top / 2) * boxHeight };
    });
    // The whole site, exact and without a glow, covers the sheets once they meet.
    const solid = 1 - between(apart, 0, 0.1);
    if (solid > 0) paint(5, chain(base, move(0, 0, 2 * gap)), { solid });
    return labels;
  };
}
