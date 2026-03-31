const express = require('express');
const mongoose = require('mongoose');

const router = express.Router();

const messageModel = require('../schemas/messages');
const userModel = require('../schemas/users');
const { CheckLogin } = require('../utils/authHandler');
const { uploadAny } = require('../utils/uploadHandler');

function getBodyField(req, key) {
  // Supports JSON body, form-data, and `messageContent[type]` style keys.
  if (!req || !req.body) return undefined;
  if (req.body[key] !== undefined) return req.body[key];
  return undefined;
}

function pickMessageContent(req) {
  // Priority: uploaded file => messageContent.type=file, messageContent.text=path
  if (req.file) {
    return { type: 'file', text: req.file.path };
  }

  let type =
    getBodyField(req, 'messageContent[type]') ??
    (req.body.messageContent && req.body.messageContent.type) ??
    getBodyField(req, 'type') ??
    'text';

  let text =
    getBodyField(req, 'messageContent[text]') ??
    (req.body.messageContent && req.body.messageContent.text) ??
    getBodyField(req, 'text');

  return { type, text };
}

// GET "/:userID"
// Lay toan bo message giua user hien tai va userID (2 chieu).
router.get('/:userID', CheckLogin, async function (req, res) {
  try {
    let me = req.user?._id;
    let otherId = req.params.userID;

    if (!mongoose.Types.ObjectId.isValid(otherId)) {
      res.status(400).send({ message: 'userID khong hop le' });
      return;
    }

    let otherExists = await userModel.exists({ _id: otherId, isDeleted: false });
    if (!otherExists) {
      res.status(404).send({ message: 'userID khong ton tai' });
      return;
    }

    let messages = await messageModel
      .find({
        $or: [
          { from: me, to: otherId },
          { from: otherId, to: me },
        ],
      })
      .sort({ createdAt: 1 })
      .populate({ path: 'from', select: 'username fullName avatarUrl' })
      .populate({ path: 'to', select: 'username fullName avatarUrl' });

    res.send(messages);
  } catch (err) {
    res.status(400).send({ message: err.message });
  }
});

// POST "/"
// Body:
// - to: userID can gui den
// - messageContent: { type: "file"|"text", text: string }
// Ho tro: multipart/form-data voi field `file` (neu co) va `to`.
router.post('/', CheckLogin, uploadAny.single('file'), async function (req, res) {
  try {
    let me = req.user?._id;
    let to = getBodyField(req, 'to');
    if (!to && req.body && req.body.toUserId) to = req.body.toUserId;

    if (!to || !mongoose.Types.ObjectId.isValid(to)) {
      res.status(400).send({ message: '`to` (userID) khong hop le' });
      return;
    }

    let toExists = await userModel.exists({ _id: to, isDeleted: false });
    if (!toExists) {
      res.status(404).send({ message: 'user nhan khong ton tai' });
      return;
    }

    let messageContent = pickMessageContent(req);
    if (!['file', 'text'].includes(messageContent.type)) {
      res.status(400).send({ message: 'messageContent.type chi nhan file|text' });
      return;
    }
    if (!messageContent.text || String(messageContent.text).trim().length === 0) {
      res.status(400).send({ message: 'messageContent.text khong duoc rong' });
      return;
    }

    let newMessage = new messageModel({
      from: me,
      to: to,
      messageContent: {
        type: messageContent.type,
        text: messageContent.text,
      },
    });

    await newMessage.save();

    let populated = await messageModel
      .findById(newMessage._id)
      .populate({ path: 'from', select: 'username fullName avatarUrl' })
      .populate({ path: 'to', select: 'username fullName avatarUrl' });

    res.send(populated);
  } catch (err) {
    res.status(400).send({ message: err.message });
  }
});

// GET "/"
// Lay message cuoi cung cua moi user ma user hien tai da nhan/tung nhan tin.
router.get('/', CheckLogin, async function (req, res) {
  try {
    let me = new mongoose.Types.ObjectId(req.user?._id);

    let data = await messageModel.aggregate([
      {
        $match: {
          $or: [{ from: me }, { to: me }],
        },
      },
      {
        $addFields: {
          otherUser: {
            $cond: [{ $eq: ['$from', me] }, '$to', '$from'],
          },
        },
      },
      { $sort: { createdAt: -1 } },
      {
        $group: {
          _id: '$otherUser',
          lastMessage: { $first: '$$ROOT' },
        },
      },
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: '_id',
          as: 'user',
        },
      },
      { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
      {
        $project: {
          user: {
            _id: '$user._id',
            username: '$user.username',
            fullName: '$user.fullName',
            avatarUrl: '$user.avatarUrl',
          },
          lastMessage: {
            _id: '$lastMessage._id',
            from: '$lastMessage.from',
            to: '$lastMessage.to',
            messageContent: '$lastMessage.messageContent',
            createdAt: '$lastMessage.createdAt',
            updatedAt: '$lastMessage.updatedAt',
          },
        },
      },
      { $sort: { 'lastMessage.createdAt': -1 } },
    ]);

    res.send(data);
  } catch (err) {
    res.status(400).send({ message: err.message });
  }
});

module.exports = router;

