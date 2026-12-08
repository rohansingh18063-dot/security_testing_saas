const express = require('express');
const router = express.Router();
const Project = require('../models/project');

router.delete('/projects/:id', async (req, res) => {
  await Project.deleteOne({ _id: req.params.id });
  res.status(204).end();
});

module.exports = router;
