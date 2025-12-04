const express = require('express');
const fs = require('fs');
const path = require('path');
const cors = require('cors');

const app = express();
app.use(cors());
// accept text/plain or any text body
app.use(express.text({ type: '*/*', limit: '10mb' }));

const outPath = path.join(__dirname, 'public', 'auto_ligand.pdb');

app.post('/save_ligand', (req, res) => {
  const pdb = req.body || '';
  if (!pdb || pdb.length < 10) {
    return res.status(400).json({ ok: false, message: 'Empty or too short body' });
  }

  fs.writeFile(outPath, pdb, 'utf8', (err) => {
    if (err) {
      console.error('Failed to write auto_ligand.pdb', err);
      return res.status(500).json({ ok: false, message: 'Failed to save' });
    }
    console.log('Saved auto_ligand.pdb to', outPath);
    res.json({ ok: true, path: '/auto_ligand.pdb' });
  });
});

const port = process.env.PORT || 5000;
app.listen(port, () => console.log('Save-server listening on port', port));
