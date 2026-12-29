const express = require('express');
const multer = require('multer');
const { previewImport, runImport } = require('../csv');

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

function handleUpload(req, res, next) {
  upload.single('arquivo')(req, res, (err) => {
    if (err) return res.status(400).json({ error: `Erro no upload: ${err.message}` });
    if (!req.file) return res.status(400).json({ error: 'Nenhum arquivo enviado (campo: arquivo)' });
    next();
  });
}

router.post('/preview', handleUpload, async (req, res, next) => {
  try {
    const result = await previewImport(req.file.buffer);
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/confirm', handleUpload, async (req, res, next) => {
  try {
    const result = await runImport(req.file.buffer, req.file.originalname || 'import.csv');
    res.json(result);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
