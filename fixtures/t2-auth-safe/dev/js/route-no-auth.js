const express = require('express');
const router = express.Router();
const Project = require('../models/project');
const { requireAuth } = require('../middleware/auth');

router.delete('/projects/:id', requireAuth, async (req, res) => {
  await Project.deleteOne({ _id: req.params.id, owner: req.user.id });
  res.status(204).end();
});

module.exports = router;
