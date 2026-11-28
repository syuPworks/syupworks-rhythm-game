(()=>{(function(){"use strict";const E="attribute vec2 p; void main() { gl_Position = vec4(p, 0.0, 1.0); }",m=`precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform float uPlay;      // 0 = watch (full light), 1 = play (dimmed)
uniform vec4 uTrack;      // horizonY, judgeY, cx, nearW (pixels, y from the top)
uniform float uFar;
uniform float uSteps;     // cloud march steps
uniform vec4 uSkip;       // P5-A7: x0, y0, x1, y1 (pixels, y from the top) under something opaque (the MELOGATARI jacket): not drawn
uniform sampler2D uNoise;

const vec3 SUN = vec3(0.3792, 0.2595, 0.8881);   // normalized
// two cloud layers around the floating camera (y = 0): the sea below, a few drifting clouds above
const float SEA_B = -4.6, SEA_T = -1.25, UP_B = 1.6, UP_T = 4.2;

// 3D value noise from one 2D table (G is R shifted by (37, 17): the next z layer)
float noise(vec3 x) {
  vec3 p = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  vec2 uv = (p.xy + vec2(37.0, 17.0) * p.z) + f.xy;
  vec2 rg = texture2D(uNoise, (uv + 0.5) / 256.0).xy;
  return mix(rg.x, rg.y, f.z);
}
float fbm(vec3 p, int oct) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { if (i >= oct) break; s += a * noise(p); p = p * 2.02 + vec3(0.13, 0.27, 0.41); a *= 0.5; }
  return s;
}
// cloud density: billowing shapes (fbm) carved by a coverage that rises with height, higher where the big masses are
float density(vec3 p, int oct) {
  bool sea = p.y < 0.5;
  float b = sea ? SEA_B : UP_B, tp = sea ? SEA_T : UP_T;
  float h = (p.y - b) / (tp - b);
  if (h < 0.0 || h > 1.0) return 0.0;
  vec3 q = p * 0.20 + vec3(uTime * 0.020, 0.0, uTime * 0.006);
  float big = noise(q * 0.23 + vec3(5.2, 1.3, 7.7));
  float shape = fbm(q, oct) + (oct < 4 ? 0.031 : 0.0) + (oct < 3 ? 0.062 : 0.0);   // the mean of the octaves left out
  float cover = sea ? 0.56 - big * 0.36 + h * 0.30 : 0.66 - big * 0.26 + abs(h - 0.4) * 0.40;
  float d = (shape - cover) * smoothstep(0.0, 0.12, h) * smoothstep(1.0, 0.55, h);
  return max(d, 0.0) * 5.0;
}
// the sky: a deep blue zenith to a pale horizon, Rayleigh (1 + cos²) and Mie (Henyey–Greenstein) scattering around the sun
float hg(float c, float g) { return (1.0 - g * g) / (4.0 * 3.14159 * pow(1.0 + g * g - 2.0 * g * c, 1.5)); }
vec3 sky(vec3 rd) {
  float mu = dot(rd, SUN), y = clamp(rd.y, 0.0, 1.0);
  vec3 zen = vec3(0.02, 0.14, 0.55), hor = vec3(0.45, 0.66, 0.93);
  vec3 col = mix(hor, zen, pow(y, 0.42));
  col *= 0.86 + 0.14 * 0.75 * (1.0 + mu * mu);                     // Rayleigh
  col += vec3(1.0, 0.88, 0.70) * hg(mu, 0.72) * 0.10;               // Mie: the bright air around the sun
  col = mix(col, vec3(0.50, 0.67, 0.90), smoothstep(0.0, -0.3, rd.y) * 0.8);   // under the horizon: haze over the sea
  return col;
}

void main() {
  vec2 frag = gl_FragCoord.xy, uv = (frag - 0.5 * uRes) / uRes.y;
  // P5-A7: under the jacket nobody sees the sky — there only the plain sky colour is worked out (no clouds, no cirrus): cheap,
  // and should a frame ever show it (the screen turning before the next sky frame) it is a soft sky, never a dark box
  float fy = uRes.y - frag.y;
  bool hidden = frag.x > uSkip.x && frag.x < uSkip.z && fy > uSkip.y && fy < uSkip.w;
  // the floating camera: drifting forward, a slow rise and fall, a slight sway (all very slow)
  float t = uTime;
  vec3 ro = vec3(sin(t * 0.019) * 2.0, 0.12 * sin(t * 0.10) + 0.06 * sin(t * 0.043), t * 0.17);
  float yaw = 0.07 * sin(t * 0.015), pitch = 0.02 * sin(t * 0.06), roll = 0.014 * sin(t * 0.05);
  vec3 rd = normalize(vec3(uv.x, uv.y + 0.02, 1.3));
  rd.yz = mat2(cos(pitch), -sin(pitch), sin(pitch), cos(pitch)) * rd.yz;
  rd.xz = mat2(cos(yaw), -sin(yaw), sin(yaw), cos(yaw)) * rd.xz;
  rd.xy = mat2(cos(roll), -sin(roll), sin(roll), cos(roll)) * rd.xy;

  vec3 skyCol = sky(rd), col = skyCol;
  float mu = max(dot(rd, SUN), 0.0);
  // high cirrus veil (one plane far above)
  if (rd.y > 0.0 && !hidden) {
    float tc = (14.0 - ro.y) / rd.y; vec3 pc = ro + rd * tc;
    float c = fbm(vec3(pc.x * 0.018 + t * 0.003, pc.z * 0.045, t * 0.002), 4);
    c = smoothstep(0.50, 0.82, c) * smoothstep(0.02, 0.3, rd.y) * 0.45;
    col = mix(col, vec3(1.0, 0.99, 0.97) + vec3(1.0, 0.9, 0.7) * pow(mu, 6.0) * 0.4, c);
  }
  // the sun: a small disk, its glow
  col += vec3(1.0, 0.94, 0.84) * (smoothstep(0.99990, 0.99996, mu) * 12.0 + pow(mu, 3000.0) * 0.7 + pow(mu, 300.0) * 0.16);

  // the cloud layer the ray goes through (the sea when looking down, the high clouds when looking up)
  float b = rd.y < 0.0 ? SEA_T : UP_B, e = rd.y < 0.0 ? SEA_B : UP_T;
  float tMin = (b - ro.y) / rd.y, tMax = min((e - ro.y) / rd.y, 80.0);
  if (abs(rd.y) < 1e-4) { tMin = 1e9; }
  vec3 acc = vec3(0.0); float T = 1.0;
  float cosS = dot(rd, SUN), phase = hg(cosS, 0.6) * 0.8 + hg(cosS, -0.2) * 0.6 + 0.12;
  float dither = fract(sin(dot(frag, vec2(12.9898, 78.233))) * 43758.5453);
  float tt = tMin + (0.16 + tMin * 0.022) * dither, steps = hidden ? 0.0 : uSteps;
  for (int i = 0; i < 64; i++) {
    if (float(i) >= steps || tt > tMax || T < 0.03) break;
    float dt = 0.16 + (tt - tMin) * 0.05 + tMin * 0.022;
    vec3 p = ro + rd * tt;
    float d = density(p, tt < 10.0 ? 4 : tt < 24.0 ? 3 : 2);   // far away: smoother (no grain from the long steps)
    if (d > 0.003) {
      // light toward the sun (two short samples): Beer–Lambert with the powder darkening of thick insides
      float h = clamp(rd.y < 0.0 ? (p.y - SEA_B) / (SEA_T - SEA_B) : (p.y - UP_B) / (UP_T - UP_B), 0.0, 1.0);
      float l = density(p + SUN * 0.8, 2) * 1.2 + (1.0 - h) * 0.55;   // one sample toward the sun + the shade deeper down
      float beer = exp(-l * 2.6) + 0.25 * exp(-l * 0.5), powder = 1.0 - exp(-d * 3.0);
      vec3 amb = mix(vec3(0.17, 0.29, 0.58), vec3(0.66, 0.80, 1.0), h);
      vec3 lit = vec3(1.0, 0.95, 0.87) * 3.8 * beer * mix(0.55, 1.0, powder) * phase + amb * (0.45 + 0.5 * h);
      float fog = 1.0 - exp(-tt * 0.024);
      lit = mix(lit, skyCol * 1.04, fog);                              // aerial perspective
      float a = 1.0 - exp(-d * dt * 1.6);
      acc += T * a * lit; T *= 1.0 - a;
    }
    tt += d > 0.003 ? dt : dt * 1.7;   // empty air: longer steps
  }
  if (rd.y < 0.0) col = mix(vec3(0.26, 0.40, 0.66), skyCol, exp(rd.y * 4.0) * 0.7);   // under the sea: the soft blue depths
  col = col * T + acc;
  // light bleeding through the thin cloud edges and the haze around the sun (a soft bloom)
  col += vec3(1.0, 0.88, 0.70) * (pow(mu, 10.0) * 0.10 + pow(mu, 60.0) * 0.22) * (0.3 + 0.7 * T);

  // filmic tone curve (ACES fit)
  col *= 0.80;
  col = clamp((col * (2.51 * col + 0.03)) / (col * (2.43 * col + 0.59) + 0.14), 0.0, 1.0);
  col = clamp(mix(vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), col, 1.18), 0.0, 1.0);   // a little more colour (the tone curve greys it)
  // a play: keep the notes clear — darker overall, darker again over the tracks
  if (uPlay > 0.5) {
    float y = uRes.y - frag.y, s = (y - uTrack.x) / (uTrack.y - uTrack.x);
    float half_ = uTrack.w * max(s, 0.0) * 0.5, dx = abs(frag.x - uTrack.z);
    float inside = 1.0 - smoothstep(half_, half_ + 10.0 + half_ * 0.15, dx);
    inside *= smoothstep(uFar - 0.03, uFar + 0.05, s);
    col *= mix(0.70, 0.32, inside);
    col = mix(col, col * vec3(0.78, 0.85, 1.0), inside * 0.5);
  }
  vec2 v = frag / uRes - 0.5; col *= 1.0 - dot(v, v) * 0.3;        // a soft vignette
  col += (dither - 0.5) / 255.0;                                    // no banding in the smooth sky
  gl_FragColor = vec4(col, 1.0);
}`;function b(){let p=49721811;const y=()=>(p=p*1664525+1013904223>>>0)/4294967296,t=new Uint8Array(256*256);for(let a=0;a<t.length;a++)t[a]=Math.floor(y()*256);const e=new Uint8Array(256*256*4);for(let a=0;a<256;a++)for(let f=0;f<256;f++){const d=(a*256+f)*4;e[d]=t[a*256+f],e[d+1]=t[(a+17&255)*256+(f+37&255)],e[d+2]=0,e[d+3]=255}return e}function k(p,y){const t=document.createElement("canvas");t.id="sky-backdrop",t.className="backdrop sky-backdrop",t.setAttribute("aria-hidden","true");const e=t.getContext("webgl",{alpha:!1,antialias:!1,depth:!1,stencil:!1,premultipliedAlpha:!1,preserveDrawingBuffer:!1,powerPreference:"high-performance"});if(!e)return null;const a=e.getShaderPrecisionFormat(e.FRAGMENT_SHADER,e.HIGH_FLOAT),f=a&&a.precision>0?m:m.replace("precision highp float;","precision mediump float;"),d=(r,s)=>{const i=e.createShader(r);return e.shaderSource(i,s),e.compileShader(i),e.getShaderParameter(i,e.COMPILE_STATUS)?i:(console.warn("sky backdrop:",e.getShaderInfoLog(i)),null)},v=d(e.VERTEX_SHADER,E),x=d(e.FRAGMENT_SHADER,f);if(!v||!x)return null;const h=e.createProgram();if(e.attachShader(h,v),e.attachShader(h,x),e.linkProgram(h),!e.getProgramParameter(h,e.LINK_STATUS))return console.warn("sky backdrop:",e.getProgramInfoLog(h)),null;e.useProgram(h);const R=e.createBuffer();e.bindBuffer(e.ARRAY_BUFFER,R),e.bufferData(e.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),e.STATIC_DRAW);const T=e.getAttribLocation(h,"p");e.enableVertexAttribArray(T),e.vertexAttribPointer(T,2,e.FLOAT,!1,0,0);const S=e.createTexture();e.bindTexture(e.TEXTURE_2D,S),e.texImage2D(e.TEXTURE_2D,0,e.RGBA,256,256,0,e.RGBA,e.UNSIGNED_BYTE,b()),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MIN_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_MAG_FILTER,e.LINEAR),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_S,e.REPEAT),e.texParameteri(e.TEXTURE_2D,e.TEXTURE_WRAP_T,e.REPEAT);const o={};for(const r of["uRes","uTime","uPlay","uTrack","uFar","uSteps","uSkip","uNoise"])o[r]=e.getUniformLocation(h,r);e.uniform1i(o.uNoise,0),e.uniform4f(o.uSkip,-1,-1,-1,-1);let g=!1;t.addEventListener("webglcontextlost",r=>{r.preventDefault(),g=!0}),p.insertBefore(t,y);const w=new Uint8Array(4);t.width=t.height=1,e.viewport(0,0,1,1),e.uniform2f(o.uRes,1,1),e.uniform1f(o.uSteps,1),e.drawArrays(e.TRIANGLES,0,3),e.readPixels(0,0,1,1,e.RGBA,e.UNSIGNED_BYTE,w);const l={frames:0,ms:0,w:0,h:0,scale:1,steps:0};return{canvas:t,lost:()=>g||e.isContextLost(),resize(r,s,i){const u=Math.max(1,Math.round(r*i)),n=Math.max(1,Math.round(s*i));(t.width!==u||t.height!==n)&&(t.width=u,t.height=n),l.w=u,l.h=n,l.scale=i},draw(r,s={}){if(g)return;const i=performance.now(),u=s.k||1,n=s.track;e.viewport(0,0,t.width,t.height),e.uniform2f(o.uRes,t.width,t.height),e.uniform1f(o.uTime,s.still?40:(Math.max(-30,r)+40)%4e3),e.uniform1f(o.uPlay,s.play?1:0),n&&(e.uniform4f(o.uTrack,n.horizonY*u,n.judgeY*u,n.cx*u,n.nearW*u),e.uniform1f(o.uFar,n.far)),l.steps=s.quality===0?26:40,e.uniform1f(o.uSteps,l.steps);const c=s.skip;l.skip=c?Math.max(0,(c[2]-c[0])*(c[3]-c[1]))/(t.width*t.height):0,c?e.uniform4f(o.uSkip,c[0],c[1],c[2],c[3]):e.uniform4f(o.uSkip,-1,-1,-1,-1),e.drawArrays(e.TRIANGLES,0,3),l.frames++,l.ms+=performance.now()-i},stats:()=>({...l,webgl:!0,precision:f===m?"highp":"mediump",renderer:(()=>{try{const r=e.getExtension("WEBGL_debug_renderer_info");return r?e.getParameter(r.UNMASKED_RENDERER_WEBGL):e.getParameter(e.RENDERER)}catch{return""}})()}),finish:()=>e.readPixels(0,0,1,1,e.RGBA,e.UNSIGNED_BYTE,w)}}window.SyupSky={create:k}})();})();
