/* ============================================================================
   SEKKA UNIFIED PLATFORM — Lightweight ISO/IEC 18004 QR Code SVG Generator
   Zero external dependencies, works 100% offline & in single-file bundles.
   Supports Byte-mode UTF-8 URLs (Versions 1..14, Error Correction Level M).
   ============================================================================ */
(function (global) {
  'use strict';

  // Reed-Solomon GF(256) with primitive polynomial 0x11D
  const EXP = new Uint8Array(512);
  const LOG = new Uint8Array(256);
  (function initGF() {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      EXP[i] = x;
      LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const root = EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], root);
      }
      poly = next;
    }
    return poly;
  }

  function rsComputeRemainder(data, ecLen) {
    const gen = rsGeneratorPoly(ecLen);
    const res = new Uint8Array(ecLen);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ res[0];
      res.copyWithin(0, 1);
      res[ecLen - 1] = 0;
      for (let j = 0; j < ecLen; j++) {
        res[j] ^= gfMul(gen[j + 1], factor);
      }
    }
    return res;
  }

  // Version 1..14 Error Correction Level M tables (ISO/IEC 18004 Table 9)
  // [version, totalDataCodewords, ecCodewordsPerBlock, group1Blocks, group1DataCW, group2Blocks, group2DataCW]
  const VERSION_M = [
    null,
    [1,  16, 10, 1, 16, 0,  0],
    [2,  28, 16, 1, 28, 0,  0],
    [3,  44, 26, 1, 44, 0,  0],
    [4,  64, 18, 2, 32, 0,  0],
    [5,  86, 24, 2, 43, 0,  0],
    [6, 108, 16, 4, 27, 0,  0],
    [7, 124, 18, 4, 31, 0,  0],
    [8, 154, 22, 2, 38, 2, 39],
    [9, 182, 22, 3, 36, 2, 37],
    [10, 216, 26, 4, 43, 1, 44],
    [11, 254, 30, 1, 50, 4, 51],
    [12, 290, 22, 6, 36, 2, 37],
    [13, 334, 22, 8, 37, 1, 38],
    [14, 365, 24, 4, 40, 5, 41]
  ];

  const ALIGN_POS = [
    [],
    [],
    [6, 18],
    [6, 22],
    [6, 26],
    [6, 30],
    [6, 34],
    [6, 22, 38],
    [6, 24, 42],
    [6, 26, 46],
    [6, 28, 50],
    [6, 30, 54],
    [6, 32, 58],
    [6, 34, 62],
    [6, 26, 46, 66]
  ];

  // BCH(15,5) format bits for Level M (00) + mask 0..7, XORed with 0x5412
  const FORMAT_M = [
    0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0
  ];

  // BCH(18,6) version info bits for versions 7..14
  const VERSION_INFO = {
    7: 0x07c94, 8: 0x085bc, 9: 0x09a99, 10: 0x0a4d3,
    11: 0x0bbf6, 12: 0x0c762, 13: 0x0d847, 14: 0x0e60d
  };

  function encodeUtf8(str) {
    if (typeof TextEncoder !== 'undefined') {
      return Array.from(new TextEncoder().encode(str));
    }
    const out = [];
    for (let i = 0; i < str.length; i++) {
      let c = str.charCodeAt(i);
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      else out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
    return out;
  }

  function chooseVersion(byteLen) {
    for (let v = 1; v < VERSION_M.length; v++) {
      const countBits = v <= 9 ? 8 : 16;
      const capBits = VERSION_M[v][1] * 8;
      if (4 + countBits + byteLen * 8 <= capBits) return v;
    }
    throw new Error('QR_DATA_TOO_LONG');
  }

  function buildCodewords(bytes, version) {
    const [, totalData, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data] = VERSION_M[version];
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
    };
    pushBits(0x4, 4); // Byte mode indicator
    pushBits(bytes.length, version <= 9 ? 8 : 16);
    for (const b of bytes) pushBits(b, 8);

    const capBits = totalData * 8;
    const term = Math.min(4, capBits - bits.length);
    for (let i = 0; i < term; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCW = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      dataCW.push(b);
    }
    const padBytes = [0xec, 0x11];
    let pIdx = 0;
    while (dataCW.length < totalData) {
      dataCW.push(padBytes[pIdx++ & 1]);
    }

    const blocks = [];
    const ecBlocks = [];
    let offset = 0;
    for (let b = 0; b < g1Blocks; b++) {
      const slice = dataCW.slice(offset, offset + g1Data);
      offset += g1Data;
      blocks.push(slice);
      ecBlocks.push(rsComputeRemainder(slice, ecPerBlock));
    }
    for (let b = 0; b < g2Blocks; b++) {
      const slice = dataCW.slice(offset, offset + g2Data);
      offset += g2Data;
      blocks.push(slice);
      ecBlocks.push(rsComputeRemainder(slice, ecPerBlock));
    }

    const interleaved = [];
    const maxDataLen = Math.max(g1Data, g2Data);
    for (let i = 0; i < maxDataLen; i++) {
      for (const blk of blocks) {
        if (i < blk.length) interleaved.push(blk[i]);
      }
    }
    for (let i = 0; i < ecPerBlock; i++) {
      for (const ec of ecBlocks) {
        interleaved.push(ec[i]);
      }
    }
    return interleaved;
  }

  function createMatrix(version, codewords) {
    const size = version * 4 + 17;
    const mod = Array.from({ length: size }, () => new Uint8Array(size));
    const isFunc = Array.from({ length: size }, () => new Uint8Array(size));

    const setFunc = (r, c, val) => {
      if (r < 0 || c < 0 || r >= size || c >= size) return;
      mod[r][c] = val ? 1 : 0;
      isFunc[r][c] = 1;
    };

    const drawFinder = (r0, c0) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = r0 + dr;
          const c = c0 + dc;
          if (r < 0 || c < 0 || r >= size || c >= size) continue;
          const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
          setFunc(r, c, dist !== 2 && dist !== 4);
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Alignment patterns
    const pos = ALIGN_POS[version];
    for (let i = 0; i < pos.length; i++) {
      for (let j = 0; j < pos.length; j++) {
        if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) continue;
        const cr = pos[i], cc = pos[j];
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dist = Math.max(Math.abs(dr), Math.abs(dc));
            setFunc(cr + dr, cc + dc, dist !== 1);
          }
        }
      }
    }

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      setFunc(6, i, (i & 1) === 0);
      setFunc(i, 6, (i & 1) === 0);
    }

    // Reserve format info areas + dark module
    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        setFunc(8, i, 0);
        setFunc(i, 8, 0);
      }
    }
    for (let i = 0; i < 8; i++) setFunc(8, size - 1 - i, 0);
    for (let i = 0; i < 7; i++) setFunc(size - 1 - i, 8, 0);
    setFunc(size - 8, 8, 1);

    // Version info for version >= 7
    if (version >= 7) {
      const vBits = VERSION_INFO[version];
      for (let i = 0; i < 18; i++) {
        const bit = (vBits >>> i) & 1;
        const a = Math.floor(i / 3);
        const b = size - 11 + (i % 3);
        setFunc(a, b, bit);
        setFunc(b, a, bit);
      }
    }

    // Place data bits in zig-zag columns
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    for (let right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      const upward = (((right + 1) & 2) === 0);
      for (let vert = 0; vert < size; vert++) {
        const r = upward ? (size - 1 - vert) : vert;
        for (let j = 0; j < 2; j++) {
          const c = right - j;
          if (isFunc[r][c]) continue;
          let bit = 0;
          if (bitIdx < totalBits) {
            bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          }
          mod[r][c] = bit;
          bitIdx++;
        }
      }
    }

    const maskFn = (mask, r, c) => {
      switch (mask) {
        case 0: return ((r + c) & 1) === 0;
        case 1: return (r & 1) === 0;
        case 2: return (c % 3) === 0;
        case 3: return ((r + c) % 3) === 0;
        case 4: return (((r >>> 1) + Math.floor(c / 3)) & 1) === 0;
        case 5: return (((r * c) & 1) + ((r * c) % 3)) === 0;
        case 6: return ((((r * c) & 1) + ((r * c) % 3)) & 1) === 0;
        case 7: return ((((r + c) & 1) + ((r * c) % 3)) & 1) === 0;
        default: return false;
      }
    };

    const writeFormat = (grid, mask) => {
      const f = FORMAT_M[mask];
      for (let i = 0; i <= 5; i++) grid[8][i] = (f >>> (14 - i)) & 1;
      grid[8][7] = (f >>> 8) & 1;
      grid[8][8] = (f >>> 7) & 1;
      grid[7][8] = (f >>> 6) & 1;
      for (let i = 9; i < 15; i++) grid[14 - i][8] = (f >>> (14 - i)) & 1;
      for (let i = 0; i < 8; i++) grid[8][size - 1 - i] = (f >>> i) & 1;
      for (let i = 0; i < 7; i++) grid[size - 7 + i][8] = (f >>> (14 - i)) & 1;
      grid[size - 8][8] = 1;
    };

    const penaltyScore = (grid) => {
      let score = 0;
      for (let r = 0; r < size; r++) {
        let runColor = grid[r][0], runLen = 1;
        for (let c = 1; c < size; c++) {
          if (grid[r][c] === runColor) {
            runLen++;
            if (runLen === 5) score += 3;
            else if (runLen > 5) score += 1;
          } else {
            runColor = grid[r][c];
            runLen = 1;
          }
        }
      }
      for (let c = 0; c < size; c++) {
        let runColor = grid[0][c], runLen = 1;
        for (let r = 1; r < size; r++) {
          if (grid[r][c] === runColor) {
            runLen++;
            if (runLen === 5) score += 3;
            else if (runLen > 5) score += 1;
          } else {
            runColor = grid[r][c];
            runLen = 1;
          }
        }
      }
      for (let r = 0; r < size - 1; r++) {
        for (let c = 0; c < size - 1; c++) {
          const v = grid[r][c];
          if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) score += 3;
        }
      }
      let dark = 0;
      for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) dark += grid[r][c];
      const k = Math.floor(Math.abs(dark * 20 - size * size * 10) / (size * size));
      score += k * 10;
      return score;
    };

    let bestGrid = null;
    let bestScore = Infinity;
    for (let mask = 0; mask < 8; mask++) {
      const grid = Array.from({ length: size }, (_, r) => {
        const row = new Uint8Array(size);
        for (let c = 0; c < size; c++) {
          row[c] = isFunc[r][c] ? mod[r][c] : (mod[r][c] ^ (maskFn(mask, r, c) ? 1 : 0));
        }
        return row;
      });
      writeFormat(grid, mask);
      const sc = penaltyScore(grid);
      if (sc < bestScore) {
        bestScore = sc;
        bestGrid = grid;
      }
    }
    return bestGrid;
  }

  function renderSvg(text, opts) {
    const o = opts || {};
    const fg = o.fg || '#1E1B2E';
    const bg = o.bg || '#FFFFFF';
    const quiet = o.quiet != null ? o.quiet : 3;
    const label = o.ariaLabel || 'رمز الاستجابة السريعة للتحميل المباشر';
    const bytes = encodeUtf8(String(text || ''));
    const version = chooseVersion(bytes.length);
    const codewords = buildCodewords(bytes, version);
    const grid = createMatrix(version, codewords);
    const n = grid.length;
    const total = n + quiet * 2;
    const paths = [];
    for (let r = 0; r < n; r++) {
      let c = 0;
      while (c < n) {
        if (!grid[r][c]) { c++; continue; }
        let start = c;
        while (c < n && grid[r][c]) c++;
        paths.push(`M${start + quiet},${r + quiet}h${c - start}v1h-${c - start}z`);
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" role="img" aria-label="${label}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="${bg}"/><path d="${paths.join('')}" fill="${fg}"/></svg>`;
  }

  global.SekkaQr = {
    renderSvg,
    _encodeMatrix: function (text) {
      const bytes = encodeUtf8(String(text || ''));
      const v = chooseVersion(bytes.length);
      return createMatrix(v, buildCodewords(bytes, v));
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
