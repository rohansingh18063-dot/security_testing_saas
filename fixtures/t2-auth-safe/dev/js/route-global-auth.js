const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const Task = require('../models/task');

router.use(requireAuth);

router.post('/tasks', async (req, res) => {
  const task = await Task.create({ title: req.body.title, owner: req.user.id });
  res.status(201).json(task);
});

module.exports = router;
