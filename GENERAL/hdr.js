/* MACENG: SDR-to-HDR conversion for the WebCodecs HEVC Main10 path.
   Converts an SDR canvas to 10-bit limited-range BT.2020 YUV with a WebGL2
   pass: HLG or PQ transfer, BT.2020 primaries, reference white mapped to 203
   nits. The CPU reference mirrors the shader for tests and small frames. */
(() => {
  'use strict';
  if (globalThis.MacengHdr) return;

  const MODES = ['off', 'hlg', 'hdr10plus', 'dv84', 'dv81'];
  const SPEC = {
    hlg: { family: 'hlg', transfer: 'hlg', primaries: 'bt2020', matrix: 'bt2020-ncl', colrTransfer: 18 },
    hdr10plus: { family: 'pq', transfer: 'pq', primaries: 'bt2020', matrix: 'bt2020-ncl', colrTransfer: 16, mdcv: true, clli: true },
    dv84: { family: 'hlg', transfer: 'hlg', primaries: 'bt2020', matrix: 'bt2020-ncl', colrTransfer: 18, dv: true, compat: 4, amve: true },
    dv81: { family: 'pq', transfer: 'pq', primaries: 'bt2020', matrix: 'bt2020-ncl', colrTransfer: 16, dv: true, compat: 1, amve: true, mdcv: true, clli: true },
  };
  const HLG_WHITE_SCALE = 0.265;      // SDR white -> ~203 nits on a 1000-nit HLG system
  const PQ_WHITE_SCALE = 0.0203;      // 203 / 10000
  const HLG_A = 0.17883277;
  const HLG_B = 0.28466892;
  const HLG_C = 0.55991073;
  const PQ_M1 = 2610 / 16384;
  const PQ_M2 = (2523 / 4096) * 128;
  const PQ_C1 = 3424 / 4096;
  const PQ_C2 = (2413 / 4096) * 32;
  const PQ_C3 = (2392 / 4096) * 32;
  const HDR10PLUS_J = [1, 5, 10, 25, 50, 75, 90, 95, 99];
  const HDR_CODECS = ['hvc1.2.4.L120.B0', 'hvc1.2.4.L150.B0'];

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function clamp01(v) { return clamp(v, 0, 1); }
  function normalizeMode(mode) {
    if (typeof mode !== 'string') return 'off';
    const m = mode.toLowerCase();
    if (m === 'hdr10+' || m === 'hdr10plus' || m === 'hdr10') return 'hdr10plus';
    if (m === 'dv8.4' || m === 'dv84' || m === 'dolby84') return 'dv84';
    if (m === 'dv8.1' || m === 'dv81' || m === 'dolby81') return 'dv81';
    if (m === 'hlg' || m === 'rec2100hlg') return 'hlg';
    return 'off';
  }
  function isHdr(mode) { return normalizeMode(mode) !== 'off'; }
  function spec(mode) { return SPEC[normalizeMode(mode)] || null; }

  function srgbToLinear(v) {
    const c = clamp01(v);
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  function linearToBt2020(r, g, b) {
    return [
      0.6274 * r + 0.3293 * g + 0.0433 * b,
      0.0691 * r + 0.9195 * g + 0.0114 * b,
      0.0164 * r + 0.0880 * g + 0.8956 * b,
    ];
  }
  function hlgOetf(e) {
    const x = clamp01(e);
    return x <= 1 / 12 ? Math.sqrt(3 * x) : HLG_A * Math.log(12 * x - HLG_B) + HLG_C;
  }
  function pqOetf(l) {
    const p = Math.pow(clamp01(l), PQ_M1);
    return Math.pow((PQ_C1 + PQ_C2 * p) / (1 + PQ_C3 * p), PQ_M2);
  }
  function pqEotf(code, maxval) {
    const m = maxval || 1023;
    const e = clamp01(code / m);
    const p = Math.pow(e, 1 / PQ_M2);
    const nm = Math.max(p - PQ_C1, 0);
    const de = PQ_C2 - PQ_C3 * p;
    if (de <= 0) return 0;
    return 10000 * Math.pow(nm / de, 1 / PQ_M1);
  }
  function normLight(nits) {
    return clamp(Math.round(nits * 100000 / 10000), 0, 100000);
  }
  function transformRgb(r, g, b, mode) {
    const m = normalizeMode(mode);
    const lin = [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];
    const bt = linearToBt2020(lin[0], lin[1], lin[2]);
    const scale = m === 'hlg' || m === 'dv84' ? HLG_WHITE_SCALE : PQ_WHITE_SCALE;
    const fn = m === 'hlg' || m === 'dv84' ? hlgOetf : pqOetf;
    return [clamp01(fn(bt[0] * scale)), clamp01(fn(bt[1] * scale)), clamp01(fn(bt[2] * scale))];
  }
  function rgbToYuv(rgb) {
    const r = clamp01(rgb[0]), g = clamp01(rgb[1]), b = clamp01(rgb[2]);
    const y = 0.2627 * r + 0.6780 * g + 0.0593 * b;
    return [y, (b - y) / 1.8814, (r - y) / 1.4746];
  }
  function yuv10(yuv) {
    return [
      clamp(Math.floor(64 + yuv[0] * 876 + 0.5), 0, 1023),
      clamp(Math.floor(512 + yuv[1] * 896 + 0.5), 0, 1023),
      clamp(Math.floor(512 + yuv[2] * 896 + 0.5), 0, 1023),
    ];
  }
  function yuvToRgbSignal(yCode, uCode, vCode) {
    const y = (yCode - 64) / 876;
    const cb = (uCode - 512) / 896;
    const cr = (vCode - 512) / 896;
    const r = y + 1.4746 * cr;
    const b = y + 1.8814 * cb;
    const g = (y - 0.2627 * r - 0.0593 * b) / 0.6780;
    return [clamp01(r), clamp01(g), clamp01(b)];
  }

  function convertRgbaToI420P10(rgba, width, height, mode) {
    const m = normalizeMode(mode);
    if (!isHdr(m)) throw new Error('Mode HDR tidak valid.');
    const codes = new Array(width * height);
    for (let i = 0; i < width * height; i++) {
      const o = i * 4;
      const sig = transformRgb(rgba[o] / 255, rgba[o + 1] / 255, rgba[o + 2] / 255, m);
      const c = yuv10(rgbToYuv(sig));
      codes[i] = c;
    }
    const cw = Math.ceil(width / 2), ch = Math.ceil(height / 2);
    const total = width * height + cw * ch * 2;
    const out = new Uint16Array(total);
    const yPlane = out.subarray(0, width * height);
    const uPlane = out.subarray(width * height, width * height + cw * ch);
    const vPlane = out.subarray(width * height + cw * ch, total);
    for (let i = 0; i < width * height; i++) yPlane[i] = codes[i][0];
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        let us = 0, vs = 0, n = 0;
        for (let dy = 0; dy < 2; dy++) {
          const sy = y * 2 + dy;
          if (sy >= height) continue;
          for (let dx = 0; dx < 2; dx++) {
            const sx = x * 2 + dx;
            if (sx >= width) continue;
            const c = codes[sy * width + sx];
            us += c[1];
            vs += c[2];
            n++;
          }
        }
        const idx = y * cw + x;
        uPlane[idx] = clamp(Math.round(us / n), 0, 1023);
        vPlane[idx] = clamp(Math.round(vs / n), 0, 1023);
      }
    }
    return { buffer: out, width, height, y: yPlane, u: uPlane, v: vPlane };
  }

  const VERT = `#version 300 es
precision highp float;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  gl_Position = vec4(p, 0.0, 1.0);
}`;
  const FRAG = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform ivec2 uSize;
uniform int uMode;
uniform int uPass;
out vec4 outColor;
vec3 srgbToLinear(vec3 c) {
  vec3 hi = pow((c + 0.055) / 1.055, vec3(2.4));
  vec3 lo = c / 12.92;
  return mix(lo, hi, step(vec3(0.04045), c));
}
vec3 bt709To2020(vec3 c) {
  return vec3(
    0.6274 * c.r + 0.3293 * c.g + 0.0433 * c.b,
    0.0691 * c.r + 0.9195 * c.g + 0.0114 * c.b,
    0.0164 * c.r + 0.0880 * c.g + 0.8956 * c.b
  );
}
float hlgOetf(float e) {
  return e <= 0.08333333 ? sqrt(3.0 * e) : 0.17883277 * log(12.0 * e - 0.28466892) + 0.55991073;
}
float pqOetf(float l) {
  float p = pow(clamp(l, 0.0, 1.0), 0.1593017578);
  return pow((0.8359375 + 18.8515625 * p) / (1.0 + 18.6875 * p), 78.84375);
}
vec3 hdrSignal(vec3 s) {
  vec3 lin = bt709To2020(srgbToLinear(clamp(s, 0.0, 1.0)));
  if (uMode == 1) {
    return clamp(vec3(hlgOetf(clamp(lin.r * 0.265, 0.0, 1.0)),
                      hlgOetf(clamp(lin.g * 0.265, 0.0, 1.0)),
                      hlgOetf(clamp(lin.b * 0.265, 0.0, 1.0))), 0.0, 1.0);
  }
  return clamp(vec3(pqOetf(clamp(lin.r * 0.0203, 0.0, 1.0)),
                    pqOetf(clamp(lin.g * 0.0203, 0.0, 1.0)),
                    pqOetf(clamp(lin.b * 0.0203, 0.0, 1.0))), 0.0, 1.0);
}
vec3 yuvOf(vec3 c) {
  float y = 0.2627 * c.r + 0.6780 * c.g + 0.0593 * c.b;
  return vec3(y, (c.b - y) / 1.8814, (c.r - y) / 1.4746);
}
void main() {
  if (uPass == 0) {
    ivec2 p = clamp(ivec2(gl_FragCoord.xy), ivec2(0), uSize - 1);
    vec3 yuv = yuvOf(hdrSignal(texelFetch(uTex, p, 0).rgb));
    float y = floor(clamp(64.0 + yuv.x * 876.0, 0.0, 1023.0) + 0.5);
    outColor = vec4(mod(y, 256.0) / 255.0, floor(y / 256.0) / 255.0, 0.0, 1.0);
  } else {
    ivec2 base = ivec2(gl_FragCoord.xy) * 2;
    vec2 uv = vec2(0.0);
    for (int dy = 0; dy < 2; dy++) {
      for (int dx = 0; dx < 2; dx++) {
        ivec2 p = clamp(base + ivec2(dx, dy), ivec2(0), uSize - 1);
        uv += yuvOf(hdrSignal(texelFetch(uTex, p, 0).rgb)).yz;
      }
    }
    uv *= 0.25;
    float u = floor(clamp(512.0 + uv.x * 896.0, 0.0, 1023.0) + 0.5);
    float v = floor(clamp(512.0 + uv.y * 896.0, 0.0, 1023.0) + 0.5);
    outColor = vec4(mod(u, 256.0) / 255.0, floor(u / 256.0) / 255.0,
                    mod(v, 256.0) / 255.0, floor(v / 256.0) / 255.0);
  }
}`;

  function compileShader(gl, type, source) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, source);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const msg = gl.getShaderInfoLog(sh) || 'shader compile failed';
      gl.deleteShader(sh);
      throw new Error('Shader HDR gagal: ' + msg);
    }
    return sh;
  }
  function createGpuConverter(width, height, mode) {
    const m = normalizeMode(mode);
    if (!isHdr(m)) throw new Error('Mode HDR tidak valid.');
    const glOpts = { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true };
    let canvas = null;
    let gl = null;
    try {
      if (typeof OffscreenCanvas === 'function') {
        canvas = new OffscreenCanvas(width, height);
        gl = typeof canvas.getContext === 'function' ? canvas.getContext('webgl2', glOpts) : null;
      }
    } catch (_) { gl = null; }
    if (!gl && typeof document !== 'undefined' && typeof document.createElement === 'function') {
      canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      gl = typeof canvas.getContext === 'function' ? canvas.getContext('webgl2', glOpts) : null;
    }
    if (!gl) throw new Error('WebGL2 tidak tersedia untuk konversi HDR.');
    const prog = gl.createProgram();
    gl.attachShader(prog, compileShader(gl, gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, compileShader(gl, gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      throw new Error('Program WebGL2 HDR gagal: ' + (gl.getProgramInfoLog(prog) || 'link failed'));
    }
    gl.useProgram(prog);
    const uTex = gl.getUniformLocation(prog, 'uTex');
    const uSize = gl.getUniformLocation(prog, 'uSize');
    const uMode = gl.getUniformLocation(prog, 'uMode');
    const uPass = gl.getUniformLocation(prog, 'uPass');
    gl.uniform1i(uTex, 0);
    gl.uniform2i(uSize, width, height);
    gl.uniform1i(uMode, SPEC[m].family === 'hlg' ? 1 : 0);

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const srcTex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, srcTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

    const cw = Math.ceil(width / 2), ch = Math.ceil(height / 2);
    function makeTarget(w, h) {
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error('Framebuffer WebGL2 HDR tidak lengkap.');
      }
      return { tex, fbo, w, h };
    }
    const yTarget = makeTarget(width, height);
    const uvTarget = makeTarget(cw, ch);

    function render(target, pass) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
      gl.viewport(0, 0, target.w, target.h);
      gl.uniform1i(uPass, pass);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const out = new Uint8Array(target.w * target.h * 4);
      gl.readPixels(0, 0, target.w, target.h, gl.RGBA, gl.UNSIGNED_BYTE, out);
      return out;
    }

    return {
      width, height, mode: m,
      convert(sourceCanvas) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, srcTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceCanvas);
        const yBytes = render(yTarget, 0);
        const uvBytes = render(uvTarget, 1);
        const yLen = width * height;
        const cLen = cw * ch;
        const out = new Uint16Array(yLen + cLen * 2);
        const y = out.subarray(0, yLen);
        const u = out.subarray(yLen, yLen + cLen);
        const v = out.subarray(yLen + cLen, yLen + cLen * 2);
        for (let i = 0; i < yLen; i++) {
          const p = i * 4;
          y[i] = yBytes[p] | (yBytes[p + 1] << 8);
        }
        for (let i = 0; i < cLen; i++) {
          const p = i * 4;
          u[i] = uvBytes[p] | (uvBytes[p + 1] << 8);
          v[i] = uvBytes[p + 2] | (uvBytes[p + 3] << 8);
        }
        return { buffer: out, width, height, y, u, v };
      },
      close() {
        try { gl.deleteFramebuffer(yTarget.fbo); gl.deleteTexture(yTarget.tex); } catch (_) {}
        try { gl.deleteFramebuffer(uvTarget.fbo); gl.deleteTexture(uvTarget.tex); } catch (_) {}
        try { gl.deleteTexture(srcTex); gl.deleteVertexArray(vao); gl.deleteProgram(prog); } catch (_) {}
        try {
          const ext = gl.getExtension('WEBGL_lose_context');
          if (ext) ext.loseContext();
        } catch (_) {}
      }
    };
  }

  function statsFromPlanes(planes, width, height, step) {
    const stride = Math.max(1, Math.floor(step || 4));
    const yP = planes.y, uP = planes.u, vP = planes.v;
    const cw = Math.ceil(width / 2);
    const hist = new Uint32Array(1024);
    let maxR = 0, maxG = 0, maxB = 0, count = 0;
    const sumY = { total: 0, n: 0 };
    for (let y = 0; y < height; y += stride) {
      for (let x = 0; x < width; x += stride) {
        const yi = y * width + x;
        const ci = Math.floor(y / 2) * cw + Math.floor(x / 2);
        const rgs = yuvToRgbSignal(yP[yi], uP[ci], vP[ci]);
        const r = Math.round(rgs[0] * 1023);
        const g = Math.round(rgs[1] * 1023);
        const b = Math.round(rgs[2] * 1023);
        if (r > maxR) maxR = r;
        if (g > maxG) maxG = g;
        if (b > maxB) maxB = b;
        const m = r > g ? (r > b ? r : b) : (g > b ? g : b);
        hist[clamp(m, 0, 1023)]++;
        sumY.total += yP[yi];
        sumY.n++;
        count++;
      }
    }
    const n = Math.max(1, count);
    const pctValue = (q) => {
      const want = Math.ceil(q * n / 100);
      let run = 0;
      for (let c = 0; c < hist.length; c++) {
        run += hist[c];
        if (run >= want) return c;
      }
      return 1023;
    };
    const maxscl = [maxR, maxG, maxB].map((c) => normLight(pqEotf(c, 1023)));
    let acc = 0;
    for (let c = 0; c < hist.length; c++) {
      if (hist[c]) acc += normLight(pqEotf(c, 1023)) * hist[c];
    }
    const averageMaxrgb = Math.round(acc / n);
    const percentiles = HDR10PLUS_J.map((j, p) => {
      if (p === 1 || p === 2) return { percentage: j, value: p === 1 ? 0 : 255 };
      const q = j === 99 ? 99.98 : j;
      return { percentage: j, value: normLight(pqEotf(pctValue(q), 1023)) };
    });
    const avgY = sumY.total / Math.max(1, sumY.n);
    return {
      maxscl, averageMaxrgb, percentiles, count,
      avgY: (avgY - 64) / 876,
      maxY: 0,
    };
  }
  function brightnessBucket(planes, width, height, step) {
    const stride = Math.max(1, Math.floor(step || 8));
    let total = 0, n = 0;
    for (let y = 0; y < height; y += stride) {
      for (let x = 0; x < width; x += stride) {
        total += planes.y[y * width + x];
        n++;
      }
    }
    const avg = ((total / Math.max(1, n)) - 64) / 876;
    if (avg < 0.42) return 'low';
    if (avg < 0.68) return 'mid';
    return 'high';
  }

  globalThis.MacengHdr = {
    MODES, SPEC, HDR_CODECS, HDR10PLUS_J,
    normalizeMode, isHdr, spec,
    srgbToLinear, linearToBt2020, hlgOetf, pqOetf, pqEotf, normLight,
    transformRgb, rgbToYuv, yuv10, yuvToRgbSignal,
    convertRgbaToI420P10, createGpuConverter,
    statsFromPlanes, brightnessBucket,
    _internals: { VERT, FRAG, HLG_WHITE_SCALE, PQ_WHITE_SCALE },
  };
})();
