import CryptoJS from 'crypto-js';

const PDF_PADDING = new Uint8Array([
  0x28, 0xBF, 0x4E, 0x5E, 0x4E, 0x75, 0x8A, 0x41,
  0x64, 0x00, 0x4E, 0x56, 0xFF, 0xFA, 0x01, 0x08,
  0x2E, 0x2E, 0x00, 0xB6, 0xD0, 0x68, 0x3E, 0x80,
  0x2F, 0x0C, 0xA9, 0xFE, 0x64, 0x53, 0x69, 0x7A
]);

function strToBytes(str) {
  const arr = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) arr[i] = str.charCodeAt(i) & 0xff;
  return arr;
}

function bytesToHex(bytes) {
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

function padPassword(pwd) {
  const out = new Uint8Array(32);
  const raw = strToBytes(pwd || '');
  const len = Math.min(raw.length, 32);
  out.set(raw.subarray(0, len), 0);
  if (len < 32) out.set(PDF_PADDING.subarray(0, 32 - len), len);
  return out;
}

function bytesToWordArray(u8) {
  const words = [];
  for (let i = 0; i < u8.length; i += 4) {
    words.push(
      ((u8[i] || 0) << 24) |
      ((u8[i + 1] || 0) << 16) |
      ((u8[i + 2] || 0) << 8) |
      (u8[i + 3] || 0)
    );
  }
  return CryptoJS.lib.WordArray.create(words, u8.length);
}

function wordArrayToBytes(wa) {
  const out = new Uint8Array(wa.sigBytes);
  for (let i = 0; i < wa.sigBytes; i++) {
    out[i] = (wa.words[i >>> 2] >>> (24 - (i % 4) * 8)) & 0xff;
  }
  return out;
}

function md5Bytes(u8) {
  return wordArrayToBytes(CryptoJS.MD5(bytesToWordArray(u8)));
}

function base64ToBytes(b64) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = b64.replace(/[^A-Za-z0-9+/=]/g, '');
  const len = clean.length;
  let pad = 0;
  if (clean.endsWith('==')) pad = 2;
  else if (clean.endsWith('=')) pad = 1;
  const out = new Uint8Array(((len * 3) >> 2) - pad);
  let p = 0;
  for (let i = 0; i < len; i += 4) {
    const c1 = chars.indexOf(clean[i]);
    const c2 = chars.indexOf(clean[i + 1]);
    const c3 = chars.indexOf(clean[i + 2]);
    const c4 = chars.indexOf(clean[i + 3]);
    out[p++] = (c1 << 2) | (c2 >> 4);
    if (c3 !== -1 && clean[i + 2] !== '=') out[p++] = ((c2 & 15) << 4) | (c3 >> 2);
    if (c4 !== -1 && clean[i + 3] !== '=') out[p++] = ((c3 & 3) << 6) | c4;
  }
  return out;
}

function bytesToBase64(bytes) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b1 = bytes[i];
    const b2 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b3 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    out += chars[b1 >> 2];
    out += chars[((b1 & 3) << 4) | (b2 >> 4)];
    out += i + 1 < bytes.length ? chars[((b2 & 15) << 2) | (b3 >> 6)] : '=';
    out += i + 2 < bytes.length ? chars[b3 & 63] : '=';
  }
  return out;
}

function rc4(key, data) {
  const S = new Uint8Array(256);
  for (let i = 0; i < 256; i++) S[i] = i;
  let j = 0;
  for (let i = 0; i < 256; i++) {
    j = (j + S[i] + key[i % key.length]) & 0xff;
    [S[i], S[j]] = [S[j], S[i]];
  }
  const out = new Uint8Array(data.length);
  let i = 0;
  j = 0;
  for (let k = 0; k < data.length; k++) {
    i = (i + 1) & 0xff;
    j = (j + S[i]) & 0xff;
    [S[i], S[j]] = [S[j], S[i]];
    out[k] = data[k] ^ S[(S[i] + S[j]) & 0xff];
  }
  return out;
}

function setupEncryption(userPwd, fileIdBytes) {
  const P = -4;
  const ownerPad = padPassword(userPwd + '_owner');
  const userPad = padPassword(userPwd);

  let oHash = md5Bytes(ownerPad);
  for (let i = 0; i < 50; i++) oHash = md5Bytes(oHash);
  const rc4KeyO = oHash.subarray(0, 16);

  let O = new Uint8Array(userPad);
  for (let iter = 0; iter < 20; iter++) {
    const iterKey = new Uint8Array(16);
    for (let k = 0; k < 16; k++) iterKey[k] = rc4KeyO[k] ^ iter;
    O = rc4(iterKey, O);
  }

  const keyInput = new Uint8Array(32 + 32 + 4 + 16);
  keyInput.set(userPad, 0);
  keyInput.set(O, 32);
  keyInput[64] = P & 0xff;
  keyInput[65] = (P >> 8) & 0xff;
  keyInput[66] = (P >> 16) & 0xff;
  keyInput[67] = (P >> 24) & 0xff;
  keyInput.set(fileIdBytes, 68);

  let encKey = md5Bytes(keyInput);
  for (let i = 0; i < 50; i++) encKey = md5Bytes(encKey.subarray(0, 16));
  encKey = encKey.subarray(0, 16);

  const uInput = new Uint8Array(32 + 16);
  uInput.set(PDF_PADDING, 0);
  uInput.set(fileIdBytes, 32);
  let U = md5Bytes(uInput);
  for (let iter = 0; iter < 20; iter++) {
    const iterKey = new Uint8Array(16);
    for (let k = 0; k < 16; k++) iterKey[k] = encKey[k] ^ iter;
    U = rc4(iterKey, U);
  }
  const fullU = new Uint8Array(32);
  fullU.set(U, 0);

  return { O, U: fullU, P, encKey };
}

function encryptStreamAES(dataBytes, encKey, objNum, genNum) {
  const salt = new Uint8Array(encKey.length + 9);
  salt.set(encKey, 0);
  salt[encKey.length] = objNum & 0xff;
  salt[encKey.length + 1] = (objNum >> 8) & 0xff;
  salt[encKey.length + 2] = (objNum >> 16) & 0xff;
  salt[encKey.length + 3] = genNum & 0xff;
  salt[encKey.length + 4] = (genNum >> 8) & 0xff;
  salt.set([0x73, 0x41, 0x6C, 0x54], encKey.length + 5);

  const objKey = md5Bytes(salt);
  const iv = new Uint8Array(16);
  for (let i = 0; i < 16; i++) iv[i] = Math.floor(Math.random() * 256);

  const encrypted = CryptoJS.AES.encrypt(
    bytesToWordArray(dataBytes),
    bytesToWordArray(objKey),
    { iv: bytesToWordArray(iv), mode: CryptoJS.mode.CBC, padding: CryptoJS.pad.Pkcs7 }
  );
  const cipherBytes = wordArrayToBytes(encrypted.ciphertext);
  const combined = new Uint8Array(16 + cipherBytes.length);
  combined.set(iv, 0);
  combined.set(cipherBytes, 16);
  return combined;
}

function escapePdfText(text) {
  return (text || '').replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

export async function buildPdfBase64({
  pages,
  marginMm = 12,
  watermarkText = '',
  watermarkOpacity = 0.5,
  digitalSignature = false,
  signatureName = 'Verified Digital Signature',
  encrypt = false,
  password = '',
  ocrText = ''
}) {
  const pageW = 595.28;
  const pageH = 841.89;
  const marginPt = marginMm * 2.83465;

  const fileId = new Uint8Array(16);
  for (let i = 0; i < 16; i++) fileId[i] = Math.floor(Math.random() * 256);
  const fileIdHex = bytesToHex(fileId);

  const encData = encrypt && password ? setupEncryption(password, fileId) : null;

  const chunks = [];
  let offset = 0;
  const xref = [];

  const writeStr = (s) => {
    const b = strToBytes(s);
    chunks.push(b);
    offset += b.length;
  };
  const writeBytes = (b) => {
    chunks.push(b);
    offset += b.length;
  };

  writeStr('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n');

  const pageObjIds = [];
  let nextObj = 5;

  const pageRecords = pages.map((p) => {
    const pId = nextObj++;
    const cId = nextObj++;
    const iId = nextObj++;
    pageObjIds.push(pId);
    return { ...p, pId, cId, iId };
  });

  const encryptObjId = encData ? nextObj++ : null;

  xref[1] = offset;
  writeStr(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);

  xref[2] = offset;
  writeStr(`2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageObjIds.length} >>\nendobj\n`);

  xref[3] = offset;
  writeStr(`3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n`);

  xref[4] = offset;
  const alpha = Math.max(0.05, Math.min(1, watermarkOpacity)).toFixed(2);
  writeStr(`4 0 obj\n<< /Type /ExtGState /ca ${alpha} /CA ${alpha} >>\nendobj\n`);

  for (let idx = 0; idx < pageRecords.length; idx++) {
    const rec = pageRecords[idx];
    const availW = Math.max(50, pageW - marginPt * 2);
    const availH = Math.max(50, pageH - marginPt * 2);

    const imgW = rec.width || 1000;
    const imgH = rec.height || 1400;
    const scale = Math.min(availW / imgW, availH / imgH);
    const drawW = imgW * scale;
    const drawH = imgH * scale;
    const drawX = (pageW - drawW) / 2;
    const drawY = (pageH - drawH) / 2;

    let streamCmds = `q\n${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${drawX.toFixed(2)} ${drawY.toFixed(2)} cm\n/Im${idx} Do\nQ\n`;

    if (ocrText) {
      streamCmds += `BT\n3 Tr\n/F1 8 Tf\n${marginPt.toFixed(1)} ${(pageH - marginPt - 10).toFixed(1)} Td\n(${escapePdfText(ocrText.slice(0, 400))}) Tj\nET\n`;
    }

    if (watermarkText && watermarkText.trim()) {
      const wm = escapePdfText(watermarkText.trim());
      streamCmds += `q\n/GS1 gs\n0.25 0.35 0.55 rg\nBT\n/F1 44 Tf\n0.7071 0.7071 -0.7071 0.7071 ${(pageW * 0.24).toFixed(1)} ${(pageH * 0.38).toFixed(1)} Tm\n(${wm}) Tj\nET\nQ\n`;
    }

    if (digitalSignature) {
      const boxW = 190;
      const boxH = 38;
      const bx = pageW - marginPt - boxW - 8;
      const by = marginPt + 8;
      const dateStr = new Date().toISOString().split('T')[0];
      streamCmds += `q\n0.08 0.50 0.24 RG\n1.2 w\n0.94 0.99 0.96 rg\n${bx.toFixed(1)} ${by.toFixed(1)} ${boxW} ${boxH} re B\n`;
      streamCmds += `0.06 0.42 0.20 rg\nBT\n/F1 9 Tf\n${(bx + 8).toFixed(1)} ${(by + 23).toFixed(1)} Td\n(DIGITALLY SIGNED - AES-256) Tj\n0 -12 Td\n(${escapePdfText(signatureName)} | ${dateStr}) Tj\nET\nQ\n`;
    }

    let contentBytes = strToBytes(streamCmds);
    if (encData) {
      contentBytes = encryptStreamAES(contentBytes, encData.encKey, rec.cId, 0);
    }

    let imgBytes = base64ToBytes(rec.base64);
    if (encData) {
      imgBytes = encryptStreamAES(imgBytes, encData.encKey, rec.iId, 0);
    }

    xref[rec.pId] = offset;
    writeStr(
      `${rec.pId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] ` +
      `/Resources << /Font << /F1 3 0 R >> /ExtGState << /GS1 4 0 R >> /XObject << /Im${idx} ${rec.iId} 0 R >> >> ` +
      `/Contents ${rec.cId} 0 R >>\nendobj\n`
    );

    xref[rec.cId] = offset;
    writeStr(`${rec.cId} 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`);
    writeBytes(contentBytes);
    writeStr(`\nendstream\nendobj\n`);

    xref[rec.iId] = offset;
    writeStr(
      `${rec.iId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${imgW} /Height ${imgH} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${imgBytes.length} >>\nstream\n`
    );
    writeBytes(imgBytes);
    writeStr(`\nendstream\nendobj\n`);
  }

  if (encData) {
    xref[encryptObjId] = offset;
    writeStr(
      `${encryptObjId} 0 obj\n<< /Filter /Standard /V 4 /R 4 /Length 128 ` +
      `/CF << /StdCF << /AuthEvent /DocOpen /CFM /AESV2 /Length 16 >> >> ` +
      `/StmF /StdCF /StrF /StdCF ` +
      `/O <${bytesToHex(encData.O)}> /U <${bytesToHex(encData.U)}> /P ${encData.P} >>\nendobj\n`
    );
  }

  const xrefStart = offset;
  writeStr(`xref\n0 ${nextObj}\n`);
  writeStr(`0000000000 65535 f \n`);
  for (let i = 1; i < nextObj; i++) {
    writeStr(`${String(xref[i]).padStart(10, '0')} 00000 n \n`);
  }

  const encryptRef = encData ? `/Encrypt ${encryptObjId} 0 R ` : '';
  writeStr(
    `trailer\n<< /Size ${nextObj} /Root 1 0 R ${encryptRef}/ID [<${fileIdHex}> <${fileIdHex}>] >>\n` +
    `startxref\n${xrefStart}\n%%EOF`
  );

  const totalLen = chunks.reduce((acc, c) => acc + c.length, 0);
  const fullPdf = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    fullPdf.set(c, pos);
    pos += c.length;
  }

  return bytesToBase64(fullPdf);
}
