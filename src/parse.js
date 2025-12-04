export function parsePDBtoCA(pdbText) {
  const lines = pdbText.split(/\r?\n/);
  const byRes = {};
  const coords = [];

  for (let L of lines) {
    if (!L) continue;
    if (L.startsWith('ATOM') || L.startsWith('HETATM')) {
      const atomName = (L.substring(12, 16) || "").trim();
      if (atomName !== 'CA') continue;

      const chain = (L.substring(21, 22) || "").trim() || ' ';
      const resSeqStr = (L.substring(22, 26) || "").trim();
      const resSeq = resSeqStr ? parseInt(resSeqStr) : null;

      const x = parseFloat(L.substring(30, 38));
      const y = parseFloat(L.substring(38, 46));
      const z = parseFloat(L.substring(46, 54));

      // Fixed key
      const key = `${chain}_${resSeq}`;

      if (!(key in byRes)) {
        byRes[key] = true;
        coords.push({ x, y, z, chain, resSeq });
      }
    }
  }

  return coords;
}
