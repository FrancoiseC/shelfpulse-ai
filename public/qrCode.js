(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ShelfPulseQR = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  // ISO/IEC 18004 Version 1-10 ECC Level L specifications
  // [version, dataCodewords, ecPerBlock, [[blockCount, dataPerBlock], ...], alignmentCenters]
  const VERSIONS_L = [
    null,
    [1, 19, 7, [[1, 19]], []],
    [2, 34, 10, [[1, 34]], [6, 18]],
    [3, 55, 15, [[1, 55]], [6, 22]],
    [4, 80, 20, [[1, 80]], [6, 26]],
    [5, 108, 26, [[1, 108]], [6, 30]],
    [6, 136, 18, [[2, 68]], [6, 34]],
    [7, 156, 20, [[2, 78]], [6, 22, 38]],
    [8, 194, 24, [[2, 97]], [6, 24, 42]],
    [9, 232, 30, [[2, 116]], [6, 26, 46]],
    [10, 274, 18, [[2, 68], [2, 69]], [6, 28, 50]],
  ];

  // GF(256) log/exp tables with primitive polynomial 0x11D
  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) {
      GF_EXP[i] = GF_EXP[i - 255];
    }
  }

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsComputeRemainder(data, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const rem = new Uint8Array(ecCount);
    for (let i = 0; i < data.length; i++) {
      const factor = data[i] ^ rem[0];
      for (let j = 0; j < ecCount - 1; j++) {
        rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
      }
      rem[ecCount - 1] = gfMul(gen[ecCount], factor);
    }
    return rem;
  }

  function encodeUtf8(str) {
    if (typeof TextEncoder !== 'undefined') {
      return Array.from(new TextEncoder().encode(str));
    }
    const bytes = [];
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (code < 0x80) bytes.push(code);
      else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
      else bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    }
    return bytes;
  }

  function selectVersion(byteLength) {
    for (let v = 1; v <= 10; v++) {
      const dataCw = VERSIONS_L[v][1];
      const countBits = v <= 9 ? 8 : 16;
      const capacityBits = dataCw * 8;
      const neededBits = 4 + countBits + byteLength * 8;
      if (neededBits <= capacityBits) return v;
    }
    return 10;
  }

  function buildDataCodewords(bytes, version) {
    const dataCw = VERSIONS_L[version][1];
    const countBits = version <= 9 ? 8 : 16;
    const maxBytes = Math.floor((dataCw * 8 - 4 - countBits) / 8);
    const payload = bytes.slice(0, maxBytes);

    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) {
        bits.push((val >>> i) & 1);
      }
    };

    // Byte mode indicator: 0100
    pushBits(0b0100, 4);
    pushBits(payload.length, countBits);
    for (const b of payload) pushBits(b, 8);

    // Terminator (up to 4 zero bits)
    const maxBits = dataCw * 8;
    const termLen = Math.min(4, maxBits - bits.length);
    for (let i = 0; i < termLen; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const codewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let byte = 0;
      for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j];
      codewords.push(byte);
    }

    const padBytes = [0xec, 0x11];
    let padIdx = 0;
    while (codewords.length < dataCw) {
      codewords.push(padBytes[padIdx % 2]);
      padIdx++;
    }
    return codewords;
  }

  function interleaveBlocks(dataCodewords, version) {
    const [, , ecPerBlock, groups] = VERSIONS_L[version];
    const dataBlocks = [];
    const ecBlocks = [];
    let offset = 0;

    for (const [count, dataLen] of groups) {
      for (let i = 0; i < count; i++) {
        const block = dataCodewords.slice(offset, offset + dataLen);
        offset += dataLen;
        dataBlocks.push(block);
        ecBlocks.push(rsComputeRemainder(block, ecPerBlock));
      }
    }

    const result = [];
    const maxDataLen = Math.max(...dataBlocks.map((b) => b.length));
    for (let i = 0; i < maxDataLen; i++) {
      for (const b of dataBlocks) {
        if (i < b.length) result.push(b[i]);
      }
    }
    for (let i = 0; i < ecPerBlock; i++) {
      for (const e of ecBlocks) {
        result.push(e[i]);
      }
    }
    return result;
  }

  function computeFormatBits(mask) {
    // ECC Level L = 01
    const data = (0b01 << 3) | mask;
    let rem = data << 10;
    for (let i = 14; i >= 10; i--) {
      if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
    }
    return ((data << 10) | rem) ^ 0x5412;
  }

  function computeVersionBits(version) {
    let rem = version << 12;
    for (let i = 17; i >= 12; i--) {
      if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
    }
    return (version << 12) | rem;
  }

  function createMatrix(version) {
    const size = version * 4 + 17;
    const modules = Array.from({ length: size }, () => new Uint8Array(size));
    const isFunction = Array.from({ length: size }, () => new Uint8Array(size));

    const setFunc = (r, c, dark) => {
      if (r < 0 || r >= size || c < 0 || c >= size) return;
      modules[r][c] = dark ? 1 : 0;
      isFunction[r][c] = 1;
    };

    // Finder patterns + separators
    const drawFinder = (top, left) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = top + dr;
          const c = left + dc;
          if (r < 0 || r >= size || c < 0 || c >= size) continue;
          const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setFunc(r, c, inOuter && (onBorder || inCore));
        }
      }
    };

    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    // Timing patterns
    for (let i = 8; i < size - 8; i++) {
      const dark = i % 2 === 0;
      setFunc(6, i, dark);
      setFunc(i, 6, dark);
    }

    // Alignment patterns
    const centers = VERSIONS_L[version][4];
    for (const cr of centers) {
      for (const cc of centers) {
        if ((cr <= 8 && cc <= 8) || (cr <= 8 && cc >= size - 9) || (cr >= size - 9 && cc <= 8)) {
          continue;
        }
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dist = Math.max(Math.abs(dr), Math.abs(dc));
            setFunc(cr + dr, cc + dc, dist === 2 || dist === 0);
          }
        }
      }
    }

    // Reserve format information areas + dark module
    for (let i = 0; i <= 8; i++) {
      if (i !== 6) {
        setFunc(8, i, false);
        setFunc(i, 8, false);
      }
    }
    for (let i = size - 8; i < size; i++) {
      setFunc(8, i, false);
      setFunc(i, 8, false);
    }
    setFunc(size - 8, 8, true); // Dark module

    // Version information (version >= 7)
    if (version >= 7) {
      const vBits = computeVersionBits(version);
      for (let i = 0; i < 18; i++) {
        const bit = ((vBits >>> i) & 1) === 1;
        const a = size - 11 + (i % 3);
        const b = Math.floor(i / 3);
        setFunc(a, b, bit);
        setFunc(b, a, bit);
      }
    }

    return { size, modules, isFunction };
  }

  function placeDataBits(matrix, codewords) {
    const { size, modules, isFunction } = matrix;
    let bitIdx = 0;
    const totalBits = codewords.length * 8;
    let upward = true;

    for (let col = size - 1; col >= 1; col -= 2) {
      if (col === 6) col = 5;
      for (let i = 0; i < size; i++) {
        const row = upward ? size - 1 - i : i;
        for (let dx = 0; dx < 2; dx++) {
          const c = col - dx;
          if (!isFunction[row][c]) {
            let bit = 0;
            if (bitIdx < totalBits) {
              const cw = codewords[bitIdx >>> 3];
              bit = (cw >>> (7 - (bitIdx & 7))) & 1;
              bitIdx++;
            }
            modules[row][c] = bit;
          }
        }
      }
      upward = !upward;
    }
  }

  function maskCondition(mask, r, c) {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  }

  function writeFormatBits(modules, size, mask) {
    const bits = computeFormatBits(mask);
    const bitAt = (i) => (bits >>> i) & 1;

    // Top-left around finder
    for (let i = 0; i <= 5; i++) modules[8][i] = bitAt(14 - i);
    modules[8][7] = bitAt(8);
    modules[8][8] = bitAt(7);
    modules[7][8] = bitAt(6);
    for (let i = 0; i <= 5; i++) modules[5 - i][8] = bitAt(5 - i);

    // Bottom-left and top-right
    for (let i = 0; i <= 6; i++) modules[size - 1 - i][8] = bitAt(14 - i);
    for (let i = 0; i <= 7; i++) modules[8][size - 8 + i] = bitAt(7 - i);
  }

  function scoreMatrix(modules, size) {
    let penalty = 0;

    // Rule 1: Runs of >= 5 same-color modules
    for (let r = 0; r < size; r++) {
      let runColor = modules[r][0];
      let runLen = 1;
      for (let c = 1; c < size; c++) {
        if (modules[r][c] === runColor) {
          runLen++;
        } else {
          if (runLen >= 5) penalty += 3 + (runLen - 5);
          runColor = modules[r][c];
          runLen = 1;
        }
      }
      if (runLen >= 5) penalty += 3 + (runLen - 5);
    }
    for (let c = 0; c < size; c++) {
      let runColor = modules[0][c];
      let runLen = 1;
      for (let r = 1; r < size; r++) {
        if (modules[r][c] === runColor) {
          runLen++;
        } else {
          if (runLen >= 5) penalty += 3 + (runLen - 5);
          runColor = modules[r][c];
          runLen = 1;
        }
      }
      if (runLen >= 5) penalty += 3 + (runLen - 5);
    }

    // Rule 2: 2x2 blocks
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = modules[r][c];
        if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) {
          penalty += 3;
        }
      }
    }

    // Rule 4: Dark/light balance
    let dark = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (modules[r][c]) dark++;
      }
    }
    const pct = (dark * 100) / (size * size);
    penalty += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return penalty;
  }

  function generateMatrix(text) {
    const bytes = encodeUtf8(String(text || 'https://wa.me/'));
    const version = selectVersion(bytes.length);
    const dataCodewords = buildDataCodewords(bytes, version);
    const finalCodewords = interleaveBlocks(dataCodewords, version);

    const base = createMatrix(version);
    placeDataBits(base, finalCodewords);

    let bestMask = 0;
    let bestScore = Infinity;
    let bestModules = null;

    for (let mask = 0; mask < 8; mask++) {
      const candidate = base.modules.map((row) => new Uint8Array(row));
      for (let r = 0; r < base.size; r++) {
        for (let c = 0; c < base.size; c++) {
          if (!base.isFunction[r][c] && maskCondition(mask, r, c)) {
            candidate[r][c] ^= 1;
          }
        }
      }
      writeFormatBits(candidate, base.size, mask);
      const s = scoreMatrix(candidate, base.size);
      if (s < bestScore) {
        bestScore = s;
        bestMask = mask;
        bestModules = candidate;
      }
    }

    return { size: base.size, version, mask: bestMask, modules: bestModules };
  }

  function buildSvgData(text) {
    const { size, modules } = generateMatrix(text);
    const quiet = 4;
    const total = size + quiet * 2;
    const paths = [];

    for (let r = 0; r < size; r++) {
      let c = 0;
      while (c < size) {
        if (modules[r][c]) {
          const start = c;
          while (c < size && modules[r][c]) c++;
          paths.push(`M${start + quiet},${r + quiet}h${c - start}v1h-${c - start}z`);
        } else {
          c++;
        }
      }
    }

    return { total, pathData: paths.join('') };
  }

  function renderSvg(text, pixelSize = 96) {
    const { total, pathData } = buildSvgData(text);
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" ` +
      `width="${pixelSize}" height="${pixelSize}" shape-rendering="crispEdges" ` +
      `role="img" aria-label="Scannable WhatsApp reservation QR code">` +
      `<rect width="${total}" height="${total}" fill="#ffffff"/>` +
      `<path d="${pathData}" fill="#0f172a"/>` +
      `</svg>`
    );
  }

  function renderSvgElement(doc, text, pixelSize = 96) {
    const ns = 'http://www.w3.org/2000/svg';
    const { total, pathData } = buildSvgData(text);
    const svg = doc.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', `0 0 ${total} ${total}`);
    svg.setAttribute('width', String(pixelSize));
    svg.setAttribute('height', String(pixelSize));
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Scannable WhatsApp reservation QR code');

    const bg = doc.createElementNS(ns, 'rect');
    bg.setAttribute('width', String(total));
    bg.setAttribute('height', String(total));
    bg.setAttribute('fill', '#ffffff');

    const path = doc.createElementNS(ns, 'path');
    path.setAttribute('d', pathData);
    path.setAttribute('fill', '#0f172a');

    svg.appendChild(bg);
    svg.appendChild(path);
    return svg;
  }

  return {
    generateMatrix,
    renderSvg,
    renderSvgElement,
  };
});
